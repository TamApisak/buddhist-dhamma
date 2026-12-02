// Tests for src/auth.js: Cloudflare Access JWT verification and EDITOR_EMAILS.
// Keys and tokens are generated at runtime by dev/dev-access.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AuthError,
  clearJwksCache,
  createAccessVerifier,
  normalizeTeamDomain,
  parseEditorEmails,
} from '../src/auth.js';
import { createDevAccess, jsonToBase64Url } from '../dev/dev-access.mjs';

const AUD = 'aud-0123456789abcdef';
const EMAIL = 'editor@example.com';
let teamCounter = 0;

/** A fresh team domain per test, so the module-scope JWKS cache never leaks between tests. */
function uniqueTeam() {
  teamCounter += 1;
  return `auth-test-${teamCounter}-${process.pid}.cloudflareaccess.com`;
}

/** A verifier over a dev Access instance, with a controllable clock and a fetch log. */
function setup({ jwksTtlMs, access: given } = {}) {
  const teamDomain = given ? given.teamDomain : uniqueTeam();
  const access = given || createDevAccess({ teamDomain, audience: AUD });
  const fetched = [];
  let nowMs = Date.UTC(2026, 10, 30, 3, 0, 0);
  const fetchImpl = async (input, init) => {
    fetched.push(typeof input === 'string' ? input : input.url);
    return access.jwksFetch(input, init);
  };
  const verifier = createAccessVerifier({ teamDomain, audience: AUD, fetchImpl, now: () => nowMs, jwksTtlMs });
  return {
    access,
    verifier,
    fetched,
    now: () => nowMs,
    setNow: (value) => {
      nowMs = value;
    },
    sign: (claims = {}, options = {}) => access.sign({ email: EMAIL, ...claims }, { nowMs, ...options }),
  };
}

async function rejectsWith(promise, reason) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof AuthError, `expected AuthError, got ${err && err.name}`);
    if (reason) assert.equal(err.reason, reason);
    return true;
  });
}

function base64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

test('a valid application token gives the email and sub', async () => {
  const t = setup();
  const result = await t.verifier.verify(await t.sign());
  assert.equal(result.email, EMAIL);
  assert.match(result.sub, /^[0-9a-f-]{36}$/);
  assert.deepEqual(t.fetched, [t.access.certsUrl]);
  assert.equal(t.access.certsUrl, `https://${t.access.teamDomain}/cdn-cgi/access/certs`);
});

test('aud must contain the audience (array or string)', async () => {
  const t = setup();
  assert.equal((await t.verifier.verify(await t.sign({ aud: ['other', AUD] }))).email, EMAIL);
  assert.equal((await t.verifier.verify(await t.sign({ aud: AUD }))).email, EMAIL);
  await rejectsWith(t.verifier.verify(await t.sign({ aud: ['other-aud'] })), 'aud');
  await rejectsWith(t.verifier.verify(await t.sign({ aud: 'other-aud' })), 'aud');
  await rejectsWith(t.verifier.verify(await t.sign({ aud: undefined })), 'aud');
  await rejectsWith(t.verifier.verify(await t.sign({ aud: [AUD.toUpperCase()] })), 'aud');
});

test('iss must be https://<team domain>', async () => {
  const t = setup();
  await rejectsWith(t.verifier.verify(await t.sign({ iss: 'https://evil.cloudflareaccess.com' })), 'iss');
  await rejectsWith(t.verifier.verify(await t.sign({ iss: t.access.teamDomain })), 'iss');
  await rejectsWith(t.verifier.verify(await t.sign({ iss: `http://${t.access.teamDomain}` })), 'iss');
  await rejectsWith(t.verifier.verify(await t.sign({ iss: undefined })), 'iss');
});

test('exp: refused once more than 30 s past, and required', async () => {
  const t = setup();
  const nowSec = Math.floor(t.now() / 1000);
  assert.equal((await t.verifier.verify(await t.sign({ exp: nowSec - 29 }))).email, EMAIL);
  await rejectsWith(t.verifier.verify(await t.sign({ exp: nowSec - 31 })), 'exp');
  await rejectsWith(t.verifier.verify(await t.sign({ exp: nowSec - 3600 })), 'exp');
  await rejectsWith(t.verifier.verify(await t.sign({ exp: undefined })), 'exp');
  await rejectsWith(t.verifier.verify(await t.sign({ exp: String(nowSec + 600) })), 'exp');
});

test('iat and nbf may be at most 60 s in the future', async () => {
  const t = setup();
  const nowSec = Math.floor(t.now() / 1000);
  assert.equal((await t.verifier.verify(await t.sign({ iat: nowSec + 59, nbf: nowSec + 59 }))).email, EMAIL);
  await rejectsWith(t.verifier.verify(await t.sign({ iat: nowSec + 61 })), 'iat');
  await rejectsWith(t.verifier.verify(await t.sign({ nbf: nowSec + 61 })), 'nbf');
  await rejectsWith(t.verifier.verify(await t.sign({ iat: 'soon' })), 'iat');
  // Both are optional.
  assert.equal((await t.verifier.verify(await t.sign({ iat: undefined, nbf: undefined }))).email, EMAIL);
});

test('alg none is refused without fetching keys', async () => {
  const t = setup();
  const kid = await t.access.currentKid();
  const nowSec = Math.floor(t.now() / 1000);
  const payload = jsonToBase64Url({ aud: [AUD], iss: t.access.issuer, exp: nowSec + 600, email: EMAIL, type: 'app' });
  const unsigned = jsonToBase64Url({ alg: 'none', kid, typ: 'JWT' }) + '.' + payload;
  await rejectsWith(t.verifier.verify(unsigned + '.'));
  await rejectsWith(t.verifier.verify(unsigned + '.' + base64Url([1, 2, 3])), 'alg');
  const noneUpper = jsonToBase64Url({ alg: 'None', kid }) + '.' + payload + '.' + base64Url([1]);
  await rejectsWith(t.verifier.verify(noneUpper), 'alg');
  assert.deepEqual(t.fetched, []);
});

test('HS256 signed with the public key as secret is refused', async () => {
  const t = setup();
  const [jwk] = await t.access.publicKeys();
  const header = jsonToBase64Url({ alg: 'HS256', kid: jwk.kid, typ: 'JWT' });
  const nowSec = Math.floor(t.now() / 1000);
  const payload = jsonToBase64Url({ aud: [AUD], iss: t.access.issuer, exp: nowSec + 600, email: EMAIL, type: 'app' });
  const secret = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(jwk.n),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode(header + '.' + payload)));
  await rejectsWith(t.verifier.verify(`${header}.${payload}.${base64Url(mac)}`), 'alg');
});

test('an unknown kid triggers exactly one refetch, then is refused', async () => {
  const t = setup();
  await t.verifier.verify(await t.sign());
  assert.equal(t.access.jwksRequests(), 1);
  await rejectsWith(t.verifier.verify(await t.sign({}, { kid: 'not-a-known-kid' })), 'kid');
  assert.equal(t.access.jwksRequests(), 2);
  await rejectsWith(t.verifier.verify(await t.sign({}, { kid: 42 })), 'kid');
  assert.equal(t.access.jwksRequests(), 2, 'a non-string kid never reaches the key lookup');
});

test('a rotated key is found by the refetch on its unknown kid', async () => {
  const t = setup();
  await t.verifier.verify(await t.sign());
  assert.equal(t.access.jwksRequests(), 1);
  await t.access.rotateKey();
  const result = await t.verifier.verify(await t.sign());
  assert.equal(result.email, EMAIL);
  assert.equal(t.access.jwksRequests(), 2);
  // The new key is now cached.
  await t.verifier.verify(await t.sign());
  assert.equal(t.access.jwksRequests(), 2);
});

test('a token signed by a key Access never published is refused', async () => {
  const t = setup();
  const stranger = createDevAccess({ teamDomain: t.access.teamDomain, audience: AUD });
  const forged = await stranger.sign({ email: EMAIL }, { nowMs: t.now() });
  await rejectsWith(t.verifier.verify(forged), 'kid');
  // Same kid as the real key, wrong private key: the signature check fails.
  const realKid = await t.access.currentKid();
  const forgedKid = await stranger.sign({ email: EMAIL }, { nowMs: t.now(), kid: realKid });
  await rejectsWith(t.verifier.verify(forgedKid), 'signature');
});

test('a bad signature or a tampered payload is refused', async () => {
  const t = setup();
  const token = await t.sign();
  const [h, p, s] = token.split('.');
  const flipped = s.slice(0, 10) + (s[10] === 'A' ? 'B' : 'A') + s.slice(11);
  await rejectsWith(t.verifier.verify(`${h}.${p}.${flipped}`), 'signature');
  const nowSec = Math.floor(t.now() / 1000);
  const evil = jsonToBase64Url({ aud: [AUD], iss: t.access.issuer, exp: nowSec + 600, email: 'attacker@example.com', type: 'app' });
  await rejectsWith(t.verifier.verify(`${h}.${evil}.${s}`), 'signature');
  await rejectsWith(t.verifier.verify(`${h}.${p}.${s.slice(0, -4)}`), undefined);
});

test('email must be a non-empty string (service tokens have none)', async () => {
  const t = setup();
  await rejectsWith(t.verifier.verify(await t.sign({ email: undefined })), 'email');
  await rejectsWith(t.verifier.verify(await t.sign({ email: '' })), 'email');
  await rejectsWith(t.verifier.verify(await t.sign({ email: '   ' })), 'email');
  await rejectsWith(t.verifier.verify(await t.sign({ email: ['editor@example.com'] })), 'email');
  // The service-token payload shape from Cloudflare's docs.
  const service = await t.sign({ email: undefined, sub: '', common_name: 'abc123.access', nbf: undefined, identity_nonce: undefined });
  await rejectsWith(t.verifier.verify(service), 'email');
});

test('type must be "app" when present', async () => {
  const t = setup();
  await rejectsWith(t.verifier.verify(await t.sign({ type: 'org' })), 'type');
  await rejectsWith(t.verifier.verify(await t.sign({ type: '' })), 'type');
  assert.equal((await t.verifier.verify(await t.sign({ type: undefined }))).email, EMAIL);
  assert.equal((await t.verifier.verify(await t.sign({ type: 'app' }))).email, EMAIL);
});

test('crit headers and malformed tokens are refused', async () => {
  const t = setup();
  await rejectsWith(t.verifier.verify(await t.sign({}, { header: { crit: ['exp'] } })), 'crit');
  for (const bad of ['', 'abc', 'a.b', 'a.b.c.d', '!!.??.**', 'abc.e30.', 'e30.e30.a', `x.${'a'.repeat(20000)}.y`, null, undefined, 42]) {
    await rejectsWith(t.verifier.verify(bad));
  }
  const header = jsonToBase64Url(['not', 'an', 'object']);
  await rejectsWith(t.verifier.verify(`${header}.${jsonToBase64Url({})}.${base64Url([1])}`), 'malformed');
});

test('the JWKS is cached at module scope with a TTL', async () => {
  const t = setup({ jwksTtlMs: 60000 });
  await t.verifier.verify(await t.sign());
  await t.verifier.verify(await t.sign());
  assert.equal(t.access.jwksRequests(), 1);

  // Another verifier for the same team shares the module-scope cache.
  let otherFetches = 0;
  const other = createAccessVerifier({
    teamDomain: t.access.teamDomain,
    audience: AUD,
    fetchImpl: async (input, init) => {
      otherFetches += 1;
      return t.access.jwksFetch(input, init);
    },
    now: t.now,
  });
  assert.equal((await other.verify(await t.sign())).email, EMAIL);
  assert.equal(otherFetches, 0);

  // After the TTL the keys are fetched again.
  t.setNow(t.now() + 60001);
  await t.verifier.verify(await t.sign());
  assert.equal(t.access.jwksRequests(), 2);

  // clearJwksCache empties it.
  clearJwksCache();
  await t.verifier.verify(await t.sign());
  assert.equal(t.access.jwksRequests(), 3);
});

test('concurrent verifications share one JWKS fetch', async () => {
  const t = setup();
  const token = await t.sign();
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => t.verifier.verify(token)));
  assert.equal(results.length, 5);
  assert.equal(t.access.jwksRequests(), 1);
});

test('no URL is ever taken from the token', async () => {
  const t = setup();
  const token = await t.sign(
    { iss: t.access.issuer },
    { header: { jku: 'https://evil.example/jwks.json', x5u: 'https://evil.example/cert.pem' } },
  );
  await t.verifier.verify(token);
  await rejectsWith(t.verifier.verify(await t.sign({}, { kid: 'https://evil.example/key' })), 'kid');
  assert.ok(t.fetched.length > 0);
  for (const url of t.fetched) assert.equal(url, t.access.certsUrl);
});

test('a JWKS endpoint failure fails closed', async () => {
  const teamDomain = uniqueTeam();
  const access = createDevAccess({ teamDomain, audience: AUD });
  const token = await access.sign({ email: EMAIL });
  for (const fetchImpl of [
    async () => new Response('oops', { status: 500 }),
    async () => new Response('not json', { status: 200 }),
    async () => {
      throw new TypeError('network down');
    },
  ]) {
    clearJwksCache();
    const verifier = createAccessVerifier({ teamDomain, audience: AUD, fetchImpl });
    await rejectsWith(verifier.verify(token), 'jwks');
  }
});

test('keys shorter than 2048 bits are ignored', async () => {
  const teamDomain = uniqueTeam();
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const fetchImpl = async () =>
    new Response(JSON.stringify({ keys: [{ kid: 'weak', kty: 'RSA', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }] }), {
      status: 200,
    });
  const nowSec = Math.floor(Date.now() / 1000);
  const signingInput =
    jsonToBase64Url({ alg: 'RS256', kid: 'weak' }) + '.' +
    jsonToBase64Url({ aud: [AUD], iss: `https://${teamDomain}`, exp: nowSec + 600, email: EMAIL });
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(signingInput)));
  const verifier = createAccessVerifier({ teamDomain, audience: AUD, fetchImpl });
  await rejectsWith(verifier.verify(`${signingInput}.${base64Url(sig)}`), 'kid');
});

test('createAccessVerifier needs a team domain and an audience', () => {
  assert.throws(() => createAccessVerifier({ teamDomain: '', audience: AUD }), TypeError);
  assert.throws(() => createAccessVerifier({ teamDomain: 'team.cloudflareaccess.com', audience: ' ' }), TypeError);
  assert.throws(() => createAccessVerifier({ teamDomain: 'not a domain', audience: AUD }), TypeError);
});

test('normalizeTeamDomain accepts a bare host and tolerates https:// and a trailing slash', () => {
  assert.equal(normalizeTeamDomain('team.cloudflareaccess.com'), 'team.cloudflareaccess.com');
  assert.equal(normalizeTeamDomain(' https://Team.CloudflareAccess.com/ '), 'team.cloudflareaccess.com');
  assert.equal(normalizeTeamDomain(''), '');
  assert.equal(normalizeTeamDomain(undefined), '');
  assert.equal(normalizeTeamDomain('http://team.cloudflareaccess.com'), '');
  assert.equal(normalizeTeamDomain('team.cloudflareaccess.com/path'), '');
  assert.equal(normalizeTeamDomain('localhost'), '');
  assert.equal(normalizeTeamDomain('evil.com#.cloudflareaccess.com'), '');
});

test('parseEditorEmails returns lowercase emails from commas, newlines or spaces', () => {
  const emails = parseEditorEmails(' Editor@Example.com, second@example.com\nTHIRD@example.org\r\n\n, fourth@example.net  ;fifth@example.com ');
  assert.deepEqual(
    [...emails].sort(),
    ['editor@example.com', 'fifth@example.com', 'fourth@example.net', 'second@example.com', 'third@example.org'],
  );
  assert.ok(emails instanceof Set);
  assert.equal(parseEditorEmails('').size, 0);
  assert.equal(parseEditorEmails(' , ,\n').size, 0);
  assert.equal(parseEditorEmails('not-an-email').size, 0);
  assert.equal(parseEditorEmails(undefined).size, 0);
  assert.equal(parseEditorEmails(null).size, 0);
});

test('parseEditorEmails finds the addresses in a list pasted from a phone, a mail program or a chat', () => {
  // Invisible characters are written as escapes: zero-width space and joiner, word joiner, BOM, NBSP.
  const pasted = [
    'Somchai <Somchai@Example.com>',
    'mailto:noi@example.com',
    '"quoted@example.com"',
    'zw\u{200B}space@example.com',
    'zw\u{200D}joiner@example.com\u{2060}',
    '\u{FEFF}bom@example.com',
    'nbsp@example.com\u{A0}\u{A0}next@example.com',
    'full\u{FF0C}width@example.com\u{FF0C}fw2@example.com', // full-width commas
    "o'brien@example.com",
    'end.of.sentence@example.com.',
    '(paren@example.com)',
  ].join(', ');
  assert.deepEqual([...parseEditorEmails(pasted)].sort(), [
    'bom@example.com', 'end.of.sentence@example.com', 'fw2@example.com', 'next@example.com', 'nbsp@example.com',
    "o'brien@example.com", 'noi@example.com', 'paren@example.com', 'quoted@example.com', 'somchai@example.com',
    'width@example.com', 'zwjoiner@example.com', 'zwspace@example.com',
  ].sort());
  // Not addresses: no domain dot, two @, nothing around the @.
  assert.equal(parseEditorEmails('editor@localhost, a@b@c.com, @, x@').size, 0);
});
