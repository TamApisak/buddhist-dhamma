// Cloudflare Access JWT verification (DESIGN.md §5 and §14).
//
// Access puts a signed application token in the request header
// `Cf-Access-Jwt-Assertion`. The Worker verifies it again (fail closed) before it
// trusts the email inside. Verified against Cloudflare's docs on 30 Nov 2026
// ("Validate JWTs" and "Application token"):
// - keys: https://<team>.cloudflareaccess.com/cdn-cgi/access/certs, field `keys` (JWK);
// - signature: RS256; match the token's `kid` to a key (keys rotate every 6 weeks,
//   and the previous key stays valid for 7 days);
// - claims: `iss` is https://<team>.cloudflareaccess.com, `aud` (an array) contains the
//   application's AUD tag, `exp` in the future, `nbf` not in the future; `type` is
//   "app" for application tokens ("org" is a global session token); service tokens
//   carry no `email`, so they are refused here.
//
// Rules: RS256 only, a known `kid` (one JWKS refetch on an unknown kid), no URL is
// ever taken from the token, and the JWKS is cached at module scope with a TTL.

const encoder = new TextEncoder();
const utf8 = new TextDecoder('utf-8', { fatal: true });

const MAX_TOKEN_LENGTH = 16384;
const MAX_JWKS_BYTES = 100000;
const EXP_LEEWAY_MS = 30000;
const FUTURE_LEEWAY_MS = 60000;
const MIN_MODULUS_BYTES = 256; // RSA 2048 bits

/** Thrown when a token is missing or invalid. `reason` is a short code for logs. */
export class AuthError extends Error {
  constructor(reason) {
    super('Access token rejected: ' + reason);
    this.name = 'AuthError';
    this.reason = reason;
  }
}

// Module-scope JWKS cache, shared by every verifier in this isolate.
// certs URL -> { keys: Map(kid -> CryptoKey), fetchedAt }
const jwksCache = new Map();
// certs URL -> Promise of a cache entry, so concurrent requests share one fetch.
const jwksInflight = new Map();

/** Empties the JWKS cache (for tests). */
export function clearJwksCache() {
  jwksCache.clear();
  jwksInflight.clear();
}

/**
 * Normalizes ACCESS_TEAM_DOMAIN to a bare host name such as
 * "team.cloudflareaccess.com". Tolerates a leading "https://" and trailing slashes.
 * Returns '' when the value is not a plain host name.
 */
export function normalizeTeamDomain(value) {
  if (typeof value !== 'string') return '';
  const host = value.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  return new RegExp(`^${label}(?:\\.${label})+$`).test(host) ? host : '';
}

// Zero-width space, non-joiner, joiner, word joiner and byte-order mark: invisible characters
// that a list pasted from a phone, a mail program or a chat can carry.
const INVISIBLE = /[\u{200B}-\u{200D}\u{2060}\u{FEFF}]/gu;
// One address: no spaces, brackets, double quotes, separators or ":" around the "@" (so the
// address is found inside "Name <a@b.com>", "mailto:a@b.com" or "\"a@b.com\""). A single quote
// may be part of an address (o'brien@…), so only quotes at either end are dropped afterwards.
const ADDRESS = /[^\s<>()[\]"`,;:]+@[^\s<>()[\]"`,;:]+/gu;

/**
 * Parses EDITOR_EMAILS into a Set of lowercase emails. The list may be separated by commas,
 * semicolons, spaces or new lines, and may be pasted with display names ("Name <a@b.com>"),
 * "mailto:", quotes, full-width punctuation or invisible characters; only the addresses count.
 */
export function parseEditorEmails(value) {
  const emails = new Set();
  if (typeof value !== 'string') return emails;
  const text = value.normalize('NFKC').replace(INVISIBLE, '');
  for (const match of text.matchAll(ADDRESS)) {
    const email = match[0].replace(/^'+|['.]+$/g, '').toLowerCase();
    if (/^[^@]+@[^@]+\.[^@]+$/.test(email)) emails.add(email);
  }
  return emails;
}

/** Decodes base64url (no padding) strictly. Throws AuthError('malformed'). */
function base64UrlToBytes(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) {
    throw new AuthError('malformed');
  }
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new AuthError('malformed');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Decodes one JWT segment as a JSON object. Throws AuthError('malformed'). */
function decodeJsonSegment(segment) {
  let value;
  try {
    value = JSON.parse(utf8.decode(base64UrlToBytes(segment)));
  } catch {
    throw new AuthError('malformed');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new AuthError('malformed');
  return value;
}

/** Imports the usable RS256 signing keys of a JWKS document. */
async function importJwks(doc) {
  const keys = new Map();
  const list = doc && Array.isArray(doc.keys) ? doc.keys.slice(0, 20) : [];
  for (const jwk of list) {
    if (!jwk || typeof jwk !== 'object') continue;
    if (jwk.kty !== 'RSA' || typeof jwk.kid !== 'string' || !jwk.kid) continue;
    if (jwk.alg !== undefined && jwk.alg !== 'RS256') continue;
    if (jwk.use !== undefined && jwk.use !== 'sig') continue;
    if (typeof jwk.n !== 'string' || typeof jwk.e !== 'string') continue;
    try {
      if (base64UrlToBytes(jwk.n).length < MIN_MODULUS_BYTES) continue;
      // Only the public members are passed on, so stray fields cannot change the key.
      const key = await crypto.subtle.importKey(
        'jwk',
        { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      keys.set(jwk.kid, key);
    } catch {
      // Skip a key that does not import.
    }
  }
  return keys;
}

/**
 * Creates a verifier for one Access application.
 *
 * @param {object} options
 * @param {string} options.teamDomain  "<team>.cloudflareaccess.com"
 * @param {string} options.audience    the application's AUD tag
 * @param {Function} [options.fetchImpl] fetch used only for the certs URL
 * @param {Function} [options.now]     clock in milliseconds
 * @param {number} [options.jwksTtlMs] how long fetched keys are trusted
 * @returns {{ verify(token: string): Promise<{ email: string, sub: string }> }}
 */
export function createAccessVerifier({
  teamDomain,
  audience,
  fetchImpl = (input, init) => fetch(input, init),
  now = () => Date.now(),
  jwksTtlMs = 600000,
} = {}) {
  const domain = normalizeTeamDomain(teamDomain);
  const aud = typeof audience === 'string' ? audience.trim() : '';
  if (!domain || !aud) throw new TypeError('createAccessVerifier needs teamDomain and audience');
  const issuer = 'https://' + domain;
  // The only URL this verifier ever fetches.
  const certsUrl = issuer + '/cdn-cgi/access/certs';

  async function fetchKeys() {
    let response;
    try {
      response = await fetchImpl(certsUrl, { method: 'GET', headers: { Accept: 'application/json' } });
    } catch {
      throw new AuthError('jwks');
    }
    if (!response || !response.ok) throw new AuthError('jwks');
    let doc;
    try {
      const text = await response.text();
      if (text.length > MAX_JWKS_BYTES) throw new Error('too large');
      doc = JSON.parse(text);
    } catch {
      throw new AuthError('jwks');
    }
    return importJwks(doc);
  }

  // Fetches the keys again; concurrent callers share one request.
  function refresh() {
    let pending = jwksInflight.get(certsUrl);
    if (!pending) {
      pending = fetchKeys()
        .then((keys) => {
          const entry = { keys, fetchedAt: now() };
          jwksCache.set(certsUrl, entry);
          return entry;
        })
        .finally(() => jwksInflight.delete(certsUrl));
      jwksInflight.set(certsUrl, pending);
    }
    return pending;
  }

  // The key for `kid`: from the cache while it is fresh, else fetched; one refetch
  // when the kid is unknown (key rotation). Returns null for an unknown kid.
  async function keyFor(kid) {
    let entry = jwksCache.get(certsUrl);
    let refreshed = false;
    if (!entry || now() - entry.fetchedAt >= jwksTtlMs || now() < entry.fetchedAt) {
      entry = await refresh();
      refreshed = true;
    }
    let key = entry.keys.get(kid);
    if (!key && !refreshed) {
      entry = await refresh();
      key = entry.keys.get(kid);
    }
    return key || null;
  }

  async function verify(token) {
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
      throw new AuthError('missing');
    }
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[2]) throw new AuthError('malformed');
    const [headerPart, payloadPart, signaturePart] = parts;

    const header = decodeJsonSegment(headerPart);
    if (header.alg !== 'RS256') throw new AuthError('alg');
    if (header.crit !== undefined) throw new AuthError('crit');
    if (typeof header.kid !== 'string' || !header.kid || header.kid.length > 256) throw new AuthError('kid');
    const payload = decodeJsonSegment(payloadPart);
    const signature = base64UrlToBytes(signaturePart);

    const key = await keyFor(header.kid);
    if (!key) throw new AuthError('kid');
    let valid = false;
    try {
      valid = await crypto.subtle.verify(
        { name: 'RSASSA-PKCS1-v1_5' },
        key,
        signature,
        encoder.encode(headerPart + '.' + payloadPart),
      );
    } catch {
      valid = false;
    }
    if (!valid) throw new AuthError('signature');

    // Claims, only after the signature holds.
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audList.some((value) => value === aud)) throw new AuthError('aud');
    if (payload.iss !== issuer) throw new AuthError('iss');
    const nowMs = now();
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) throw new AuthError('exp');
    if (!(payload.exp * 1000 > nowMs - EXP_LEEWAY_MS)) throw new AuthError('exp');
    for (const claim of ['iat', 'nbf']) {
      if (payload[claim] === undefined) continue;
      if (typeof payload[claim] !== 'number' || !Number.isFinite(payload[claim])) throw new AuthError(claim);
      if (payload[claim] * 1000 > nowMs + FUTURE_LEEWAY_MS) throw new AuthError(claim);
    }
    if (typeof payload.email !== 'string' || payload.email.trim() === '') throw new AuthError('email');
    if (payload.type !== undefined && payload.type !== 'app') throw new AuthError('type');

    return { email: payload.email.trim(), sub: typeof payload.sub === 'string' ? payload.sub : '' };
  }

  return { verify };
}
