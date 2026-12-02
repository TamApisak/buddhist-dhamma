// A local stand-in for Cloudflare Access (DESIGN.md §14), for tests and the dev server.
//
// createDevAccess({ teamDomain, audience }) returns:
// - jwksFetch(input, init): a fetch that serves https://<teamDomain>/cdn-cgi/access/certs
//   like Access does ({ keys: [JWK, …] }) and 404 for anything else;
// - sign(claims, options): a signed RS256 application token, with Access-like
//   default claims (iss, aud, iat, nbf, exp, type "app", sub). A claim set to
//   undefined is left out, so tests can drop one.
// - rotateKey(): starts signing with a new key, keeping the previous one published
//   (Access keeps the previous key valid for 7 days after a rotation).
//
// Keys are RSASSA-PKCS1-v1_5 2048-bit, generated at runtime and kept in memory only.
// Nothing here is a secret, and no key or token is ever written to a file.

const encoder = new TextEncoder();

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** base64url of the UTF-8 JSON of `value`, as in a JWT segment. */
export function jsonToBase64Url(value) {
  return bytesToBase64Url(encoder.encode(JSON.stringify(value)));
}

function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function newSigningKey() {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const kid = randomHex(32);
  return {
    kid,
    privateKey: pair.privateKey,
    jwk: { kid, kty: 'RSA', alg: 'RS256', use: 'sig', e: publicJwk.e, n: publicJwk.n },
  };
}

/** A stable, UUID-shaped user id per email, like Access's `sub`. */
async function subFor(email) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(String(email))));
  const hex = Array.from(digest.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function requestUrl(input) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input && typeof input.url === 'string' ? input.url : String(input);
}

export function createDevAccess({ teamDomain = 'dev.cloudflareaccess.com', audience = 'dev-aud' } = {}) {
  const issuer = 'https://' + teamDomain;
  const certsUrl = issuer + '/cdn-cgi/access/certs';
  let keys = []; // published keys, the signing key first
  const ready = newSigningKey().then((key) => {
    keys = [key];
  });
  let jwksRequests = 0;

  /** Serves the certs URL like Cloudflare Access; 404 for any other URL. */
  async function jwksFetch(input, init = {}) {
    const url = requestUrl(input);
    const method = String(init.method || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
    if (url !== certsUrl || method !== 'GET') {
      return new Response(JSON.stringify({ error: 'not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }
    await ready;
    jwksRequests++;
    return new Response(JSON.stringify({ keys: keys.map((key) => key.jwk) }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  /**
   * Signs an application token.
   * @param {object} claims   merged over the defaults; undefined removes a claim
   * @param {{ kid?: string, header?: object, nowMs?: number }} [options]
   */
  async function sign(claims = {}, { kid, header = {}, nowMs = Date.now() } = {}) {
    await ready;
    const key = keys[0];
    const nowSec = Math.floor(nowMs / 1000);
    const email = claims.email;
    const payload = {
      aud: [audience],
      exp: nowSec + 600,
      iat: nowSec,
      nbf: nowSec,
      iss: issuer,
      type: 'app',
      identity_nonce: randomHex(8),
      sub: email ? await subFor(email) : '',
      country: 'TH',
      ...claims,
    };
    for (const name of Object.keys(payload)) {
      if (payload[name] === undefined) delete payload[name];
    }
    const head = { alg: 'RS256', kid: kid === undefined ? key.kid : kid, typ: 'JWT', ...header };
    const signingInput = jsonToBase64Url(head) + '.' + jsonToBase64Url(payload);
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, encoder.encode(signingInput));
    return signingInput + '.' + bytesToBase64Url(new Uint8Array(signature));
  }

  /** Signs with a new key from now on; the previous key stays published unless dropped. */
  async function rotateKey({ keepPrevious = true } = {}) {
    await ready;
    const next = await newSigningKey();
    keys = keepPrevious ? [next, keys[0]] : [next];
    return next.kid;
  }

  return {
    teamDomain,
    audience,
    issuer,
    certsUrl,
    jwksFetch,
    sign,
    rotateKey,
    /** How many times the certs URL was fetched. */
    jwksRequests: () => jwksRequests,
    /** The published JWKs (copies). */
    publicKeys: async () => {
      await ready;
      return keys.map((key) => ({ ...key.jwk }));
    },
    /** The kid of the current signing key. */
    currentKid: async () => {
      await ready;
      return keys[0].kid;
    },
  };
}
