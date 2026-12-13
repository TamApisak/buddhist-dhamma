// Tests for public/rules.js: the string normalization and the link, secret and reserved-id rules
// that the Worker (src/validate.js) and the editor UI (public/app.js, public/form-diff.js) share
// (DESIGN.md §7).
// Every secret-shaped value is built from pieces at run time: this file must never hold anything
// that a secret scan of the repository (backend/tools/check-all.mjs) would flag.
// Invisible characters are written as \u{…} escapes, never raw.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  RULE_MESSAGES, cleanLine, cleanText, escapeHtml, findSecret, hasSecret, paragraphsSecretProblem, reservedIdProblem,
  secretMessage, secretProblem, textToParagraphs, urlProblem,
} from '../public/rules.js';
import * as text from '../src/text.js';

const piece = (...parts) => parts.join('');
const linkMessage = (part) => `ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (${part}) กรุณาลบส่วนนั้นออกก่อนบันทึก`;
const textMessage = (part) => `ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (${part}) กรุณาลบส่วนนั้นออกก่อนบันทึก`;

test('urlProblem: https links as typed, nothing a browser would resolve against the page', () => {
  for (const url of ['https://example.com', 'HTTPS://Example.com/X', 'https://th.wikipedia.org/wiki/หลวงปู่มั่น', 'https://x.org/a//b']) {
    assert.equal(urlProblem(url), null, url);
  }
  for (const url of ['https:/x.org', 'https:x.org', 'https:.', 'http://x.org', '//x.org', 'x.org', 'https://', 'javascript:alert(1)']) {
    assert.equal(urlProblem(url), RULE_MESSAGES.url, url);
  }
  // Exactly two slashes after "https:". A browser and new URL() read "https:///x.org" as a link to
  // x.org, but it is a typing slip, and the message says what to fix.
  for (const url of ['https:///x.org', 'HTTPS:///x.org/a', 'https:////x.org', 'https:///']) {
    assert.equal(urlProblem(url), RULE_MESSAGES.urlSlashes, url);
  }
  assert.equal(RULE_MESSAGES.urlSlashes, 'หลัง https: ต้องมีเครื่องหมาย / สองตัวพอดี กรุณาลบ / ที่เกินมาออก');
  assert.equal(urlProblem('https:\\\\x.org'), RULE_MESSAGES.urlChars, 'a backslash is refused anywhere');
  assert.equal(urlProblem('https://a b'), RULE_MESSAGES.urlChars);
  assert.equal(urlProblem('https://u:p@x.org'), RULE_MESSAGES.urlCredentials);
  assert.equal(urlProblem('https://x.org/' + 'a'.repeat(1987)), RULE_MESSAGES.urlTooLong); // 2,001 characters
  assert.equal(urlProblem('https://x.org/' + 'a'.repeat(1986)), null); // 2,000
});

test('hasSecret: every pattern of the board secret scan', () => {
  const samples = {
    'private key block': piece('-----BEGIN ', 'RSA PRIVATE KEY-----\n', 'MIIEow', 'IBAAKCAQEA'.repeat(5)),
    'private key header alone': piece('-----BEGIN ', 'PRIVATE KEY-----'),
    private_key_id: piece('"private', '_key_id": "', '0123abcd'.repeat(5), '"'),
    'service account': piece('{"type": "service', '_account"}'),
    'GitHub token': piece('gh', 'p_', 'Ab1Cd2Ef3'.repeat(4)),
    'GitHub token (server)': piece('gh', 's_', 'Ab1Cd2Ef3'.repeat(4)),
    'GitHub fine-grained token': piece('github', '_pat_', 'A1b2C3d4_'.repeat(7)),
    'Google OAuth access token': piece('ya', '29.', 'a0B1c2D3e4'.repeat(3)),
    'Google OAuth refresh token': piece('1/', '/0', 'a0B1c2D3e4'.repeat(3)),
    'Google API key': piece('AI', 'za', 'Sy', 'B1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6R7'.slice(0, 33)),
    'AWS access key': piece('AK', 'IA', 'IOSFODNN7EXAMPLE'),
    'AWS temporary key': piece('AS', 'IA', 'IOSFODNN7EXAMPLE'),
    'Slack token': piece('xo', 'xp-', '1234567890-abc'),
    'Stripe live key': piece('sk', '_live_', 'a1B2c3D4e5F6g7H8i9J0k1'),
    'Stripe restricted key': piece('rk', '_live_', 'a1B2c3D4e5F6g7H8i9J0k1'),
    'signed JWT': piece('ey', 'J', 'hbGciOiJSUzI1NiJ9', '.', 'ey', 'J', 'zdWIiOiIxMjM0In0', '.', 'Sig_-'.repeat(5)),
    'Worker secret value': piece('CLOUDFLARE', '_API_TOKEN = ', 'q1W2e3R4t5Y6u7I8o9P0a1S2'),
  };
  for (const [name, value] of Object.entries(samples)) {
    assert.equal(hasSecret(value), true, name);
    assert.equal(hasSecret(`ข้อความก่อน ${value} ข้อความหลัง`), true, `${name} inside text`);
    // The message names the start of the match, which the editor can find in the text: at most
    // 16 characters, then "…".
    const part = findSecret(value);
    assert.ok(part.length <= 17 && value.replace(/\s+/g, ' ').includes(part.replace(/…$/, '')), `${name}: ${part}`);
    assert.equal(secretProblem(value), textMessage(part), name);
    assert.equal(secretProblem(`ข้อความก่อน ${value} ข้อความหลัง`), textMessage(part), `${name} inside text`);
  }
  const token = samples['GitHub token'];
  assert.equal(findSecret(token), token.slice(0, 16) + '…');
  assert.equal(secretProblem(`https://x.example/files/${token}`), linkMessage(token.slice(0, 16) + '…'), 'a link says "ลิงก์นี้"');
  // A key block whose line break the content file stores as the two characters "\n".
  assert.equal(hasSecret(piece('-----BEGIN ', 'EC PRIVATE KEY-----\\n', 'A'.repeat(48))), true);
  // URL-encoded inside a link.
  assert.equal(hasSecret(piece('https://x.example/?next=', encodeURIComponent(piece('gh', 'p_', 'Ab1Cd2Ef3'.repeat(4))))), true);
});

test('hasSecret: the signed-JWT pattern takes linear time, and still finds a token after "-"', () => {
  const jwt = piece('ey', 'J', 'hbGciOiJSUzI1NiJ9', '.', 'ey', 'J', 'zdWIiOiIxMjM0In0', '.', 'Sig_-'.repeat(5));
  assert.equal(findSecret(`a-${jwt}`), jwt.slice(0, 16) + '…');
  assert.equal(findSecret(`${piece('ey', 'J')}-${jwt}`), `${piece('ey', 'J')}-${jwt}`.slice(0, 16) + '…');
  assert.equal(findSecret(`${piece('ey', 'J', 'short')}.${jwt}`), jwt.slice(0, 16) + '…', 'a run too short, then a token');
  assert.equal(findSecret(`${piece('ey', 'J', 'zdWIiOiIxMjM0In0')}.Sig ${jwt}`), jwt.slice(0, 16) + '…', 'a near miss, then a token');
  // A run is tried only where the pattern can start (after a word boundary): one that starts inside
  // a word would take in the token's own "eyJ" and skip it.
  for (const word of [piece('k', 'ey', 'J'), piece('hon', 'ey', 'J', 'ar')]) {
    assert.equal(findSecret(`${word}-${jwt}`), jwt.slice(0, 16) + '…', word);
  }
  // Every call scans from the start, also after one that found a token. Its form after a line
  // break is the one place the scan as typed is needed: the JSON form there has "\n" before "eyJ".
  assert.equal(findSecret(`${'ก'.repeat(300)} ${jwt}`), jwt.slice(0, 16) + '…');
  assert.equal(findSecret(`บทความ\n${jwt}\nจบ`), jwt.slice(0, 16) + '…', 'a second call');
  // Every "eyJ" after "-" can start a match; tried from each one, this run took about 6 s. The CPU
  // time this process used, not the time on the clock, which other work on the machine stretches.
  const run = piece('ey', 'J', '-').repeat(25000);
  const started = process.cpuUsage();
  assert.equal(findSecret(run), null);
  const used = process.cpuUsage(started);
  assert.ok((used.user + used.system) / 1000 < 200, `${(used.user + used.system) / 1000} ms`);
});

test('hasSecret: credential parameters in links, in any case, also inside text', () => {
  const names = ['key', 'KEY', 'api_key', 'apiKey', 'api-key', 'x-api-key', 'token', 'access_token', 'refresh_token',
    'auth', 'Signature', 'X-Amz-Signature', 'X-Goog-Signature', 'X-Amz-Credential', 'X-Amz-Security-Token',
    'password', 'secret', 'client_secret', 'pwd', 'api_sig', 'url-sig'];
  for (const name of names) {
    assert.equal(hasSecret(`https://x.example/p?a=1&${name}=v`), true, name);
    assert.equal(hasSecret(`https://x.example/p?${name}=v`), true, name);
    assert.equal(hasSecret(`https://x.example/p#${name}=v`), true, `${name} in the fragment`);
    assert.equal(hasSecret(`ดูที่ https://x.example/p?${name}=v นะ`), true, `${name} inside text`);
    // The message names the parameter as it is written, so the editor can find it.
    assert.equal(secretProblem(`https://x.example/p?a=1&${name}=v`), linkMessage(`${name}=`), name);
    assert.equal(secretProblem(`ดูที่ https://x.example/p?${name}=v นะ`), textMessage(`${name}=`), `${name} inside text`);
  }
  assert.equal(hasSecret('https://x.example/p?%74oken=v'), true, 'an encoded name');
  assert.equal(secretProblem('https://x.example/p?%74oken=v'), linkMessage('%74oken='));
  assert.equal(hasSecret('https://x.example/p?a=1&amp;token=v'), true, 'an HTML-escaped separator');
  // Inside an encoded link, the name is found once decoded.
  assert.equal(secretProblem(`https://x.example/go?next=${encodeURIComponent('https://y.example/?key=v')}`), linkMessage('key='));
  // A very long name keeps its end.
  const long = `${'a-'.repeat(40)}api-key`;
  assert.equal(findSecret(`https://x.example/?${long}=v`), `…${long.slice(-39)}=`);
  const fine = ['https://www.youtube.com/watch?v=abc&t=10', 'https://x.example/?keywords=a&authuser=0&monkey=1&resourcekey=0-x',
    'https://so07.tci-thaijo.org/index.php/JMCR/article/view/10373', 'https://th.wikipedia.org/wiki/หลวงปู่มั่น_ภูริทตฺโต',
    'คำสำคัญ: token, key, password (ในเชิงแนวคิด)', 'ถาม? ตอบ', '', 'eyJ แต่ไม่ใช่โทเค็น', 'AKIA สั้นเกินไป',
    // An ordinary Google Books link carries a bare "sig" (and "ots"), which is no credential.
    'https://books.google.co.th/books?id=Ab12Cd34EfGH&pg=PA15&lpg=PA15&dq=x&source=bl&ots=aBcD12-x9Z&sig=AbC12dEf-g_HiJ3kL&hl=th&sa=X',
    'https://books.google.com/books?id=Ab12Cd34EfGH&printsec=frontcover&sig=AbC12dEf&hl=en', 'https://x.example/p?signal=1&sigma=2&design=3'];
  for (const text of fine) {
    assert.equal(hasSecret(text), false, text);
    assert.equal(secretProblem(text), null, text);
  }
  assert.equal(secretProblem('ข้อความธรรมดา'), null);
  assert.equal(hasSecret(null), false);
  assert.equal(hasSecret(42), false);
  assert.equal(findSecret(undefined), null);
});

test('hasSecret: the bare "sig" of an Azure Storage SAS link, but not of a Google Books link', () => {
  // A shared access signature (SAS) link grants access to an Azure storage account. Built from
  // pieces, so no line of this file holds a SAS-shaped link.
  const sig = piece('si', 'g=AbC12dEf');
  const sasQuery = ['sv=2022-11-02', 'ss=b', 'srt=o', 'sp=r', 'se=2027-01-01T00:00:00Z', 'spr=https', sig].join('&');
  // On an Azure Storage host a "sig" alone is enough, however the host is written.
  const hosts = ['acct.blob.core.windows.net', 'acct.dfs.core.windows.net:443', 'ACCT.FILE.CORE.WINDOWS.NET.',
    'acct.z12.blob.storage.azure.net', 'acct.blob.core.chinacloudapi.cn', 'acct.blob.core.usgovcloudapi.net',
    'acct.blob.core.cloudapi.de', 'acct.blob.core.windows%2Enet', 'acct.blob.core.windows\u{FF0E}net'];
  for (const host of hosts) {
    assert.equal(secretProblem(`https://${host}/c/b.pdf?${sig}`), linkMessage('sig='), host);
    assert.equal(secretProblem(`https://${host}/c/b.pdf?${sasQuery}`), linkMessage('sig='), `${host} with the SAS parameters`);
  }
  // The host is read the way new URL() and a browser read it: any number of slashes or
  // backslashes may follow the scheme.
  for (const start of ['https:///', 'https:////', 'HTTPS:///', 'https:\\\\', 'https:/\\/', 'https:']) {
    const link = `${start}acct.blob.core.windows.net/c/b.pdf?${sig}`;
    assert.equal(new URL(link).hostname, 'acct.blob.core.windows.net', link);
    assert.equal(findSecret(link), 'sig=', link);
    assert.equal(findSecret(`อ่านที่ ${link} นะ`), 'sig=', `${link} inside text`);
  }
  assert.equal(secretProblem(`https:///acct.blob.core.windows.net/c/b.pdf?${sig}`), linkMessage('sig='));
  // On any other host (a custom domain, a CDN), a "sig" next to another SAS parameter, in any
  // order and case, also in the fragment. The message names the "sig" as it is written.
  for (const name of ['sv', 'ss', 'srt', 'sp', 'se', 'st', 'spr', 'sip', 'sr', 'si', 'skn', 'SV']) {
    assert.equal(secretProblem(`https://files.example.org/c/b.pdf?${name}=x&${sig}`), linkMessage('sig='), name);
    assert.equal(secretProblem(`https://files.example.org/c/b.pdf?${sig}#${name}=x`), linkMessage('sig='), `${name} after it`);
  }
  assert.equal(secretProblem(`https://files.example.org/f?sv=1&${sig.toUpperCase()}`), linkMessage('SIG='));
  // Inside a text, URL-encoded inside another link, and in the HTML the server stores.
  const sas = `https://acct.blob.core.windows.net/c/b.pdf?${sasQuery}`;
  assert.equal(secretProblem(`อ่านไฟล์ที่ ${sas} นะ`), textMessage('sig='));
  assert.equal(secretProblem(`ดูที่${sas}ครับ`), textMessage('sig='), 'Thai text right next to the link');
  assert.equal(secretProblem(`https://x.example/go?next=${encodeURIComponent(sas)}`), linkMessage('sig='));
  assert.equal(secretProblem(`https://x.example/go?next=${encodeURIComponent(`https://acct.blob.core.windows.net/c?${sig}`)}`),
    linkMessage('sig='), 'an encoded Azure link with a "sig" alone');
  assert.equal(secretProblem(`<p>${sas.replaceAll('&', '&amp;')}</p>`), textMessage('sig='));
  // Still fine: Google Books links, a "sig" with no SAS around it, Azure links without one, a
  // Google Books link beside another link with SAS-like parameters of its own, and a host that
  // only looks like Azure Storage.
  const books = 'https://books.google.co.th/books?id=Ab12Cd34EfGH&pg=PA15&lpg=PA15&dq=x&source=bl&ots=aBcD12-x9Z&sig=AbC12dEf-g_HiJ3kL&hl=th&sa=X';
  const fine = [books, `${books}#v=onepage&q&f=false`, `https://x.example/p?${sig}`, 'https://acct.blob.core.windows.net/c/b.pdf',
    'https://acct.blob.core.windows.net/c/b.pdf?sp=r&sv=2022-11-02', `อ่าน ${books} และ https://example.org/page?sp=2&se=3`,
    `https://core.windows.net.example.org/x?${sig}`, `https://example.org/acct.blob.core.windows.net?${sig}`];
  for (const text of fine) assert.equal(secretProblem(text), null, text);
});

test('hasSecret: a Service Bus or Event Hubs SAS token, also when its "sig" comes first', () => {
  // "SharedAccessSignature sig=…&se=…&skn=…&sr=…": the first parameter has no "?", "&", "#" or
  // ";" before it. Built from pieces at run time.
  const word = piece('Shared', 'AccessSignature');
  const parts = [piece('si', 'g=AbC12dEf%2Bx'), 'se=1767225600', 'skn=RootManage', 'sr=https%3A%2F%2Fns.servicebus.windows.net%2F'];
  const orders = [parts, [parts[3], parts[0], parts[1], parts[2]], [parts[1], parts[2], parts[0]], [parts[0].toUpperCase(), parts[2]]];
  for (const order of orders) {
    const token = `${word} ${order.join('&')}`;
    const part = order.find((p) => /^sig=/i.test(p)).slice(0, 4);
    assert.equal(secretProblem(token), textMessage(part), token);
    assert.equal(secretProblem(`ใส่ค่า ${token} ในหัวข้อ Authorization`), textMessage(part), `${token} inside text`);
    assert.equal(secretProblem(`"${token}"`), textMessage(part), `${token} in quotes`);
    // Pasted without the word, in a connection string, form-encoded or URL-encoded.
    assert.equal(secretProblem(order.join('&')), textMessage(part), 'the parameters alone');
    assert.equal(secretProblem(`Endpoint=sb://ns.servicebus.windows.net/;${word}=${token}`), textMessage(part), 'in a connection string');
    assert.equal(secretProblem(`${word}=${order.join('&')}`), textMessage(part), 'right after "SharedAccessSignature="');
    assert.equal(secretProblem(`${word}+${order.join('&')}`), textMessage(part), 'form-encoded');
    assert.equal(secretProblem(`https://x.example/?h=${encodeURIComponent(token)}`), linkMessage(part), 'URL-encoded inside a link');
  }
  // A storage connection string carries its SAS the same way.
  const storage = piece('BlobEndpoint=https://acct.blob.core.windows.net/;', word, '=', 'si', 'g=AbC12dEf');
  assert.equal(secretProblem(storage), textMessage('sig='), 'a "sig" alone, next to an Azure Storage host');
  // Still fine: a "sig" with no SAS parameter beside it, at the start of a piece too, and the word alone.
  for (const text of ['sig=AbC12dEf&hl=th', `ดู ${piece('si', 'g=AbC12dEf')} และ https://example.org/page?sp=2`, `คำว่า ${word} ในบทความ`]) {
    assert.equal(secretProblem(text), null, text);
  }
});

test('hasSecret: the key of an Azure connection string (AccountKey=, SharedAccessKey=)', () => {
  // Built from pieces at run time, so no line of this file holds a connection string with a key.
  const value = piece('Zm9v', 'YmFy'.repeat(10), '==');
  const storage = piece('DefaultEndpointsProtocol=https;AccountName=acct;Account', 'Key=', value, ';EndpointSuffix=core.windows.net');
  const bus = piece('Endpoint=sb://ns.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccess', 'Key=', value);
  assert.equal(secretProblem(storage), textMessage('AccountKey='));
  assert.equal(secretProblem(bus), textMessage('SharedAccessKey='));
  // Any case, after ";", at the start, after whitespace (a line break too), with spaces around "=".
  const cases = {
    [piece('account', 'key=', value)]: 'accountkey=',
    [piece('ACCOUNT', 'KEY = ', value)]: 'ACCOUNTKEY=',
    [piece('ใส่ค่า SharedAccess', 'Key=', value)]: 'SharedAccessKey=',
    [piece('บรรทัดแรก\nAccount', 'Key=', value)]: 'AccountKey=',
    [piece('a=1; Account', 'Key =', value)]: 'AccountKey=',
  };
  for (const [text, part] of Object.entries(cases)) assert.equal(secretProblem(text), textMessage(part), JSON.stringify(text));
  // URL-encoded inside a link, and in JSON.
  assert.equal(secretProblem(`https://x.example/?cs=${encodeURIComponent(storage)}`), linkMessage('AccountKey='));
  assert.equal(secretProblem(JSON.stringify({ connection: bus })), textMessage('SharedAccessKey='));
  // The names beside the key, and names that only contain it, are fine.
  for (const text of ['AccountName=acct;SharedAccessKeyName=RootManageSharedAccessKey', piece('MyAccount', 'Key=1'),
    piece('AccountKeys', '=1'), 'คำว่า AccountKey ในบทความ']) {
    assert.equal(secretProblem(text), null, text);
  }
});

test('cleanLine and cleanText: the Worker\'s normalization, which the editor UI reads text with too', () => {
  // One line: breaks and tabs become spaces; controls, bidi controls and a stray BOM go;
  // whitespace runs collapse; the result is NFC.
  assert.equal(cleanLine(' a\tb\r\nc\u{85}d\u{2028}e\u{2029}f '), 'a b c d e f');
  assert.equal(cleanLine('a\u{0}b\u{7}c\u{7F}d\u{80}e\u{9F}f\u{FEFF}g'), 'abcdefg');
  assert.equal(cleanLine('a\u{202A}b\u{202E}c\u{2066}d\u{2069}e'), 'abcde');
  assert.equal(cleanLine('a\u{A0}\u{A0}b\u{3000}c'), 'a b c');
  assert.equal(cleanLine('Cafe\u{301}'), 'Caf\u{E9}');
  // Paragraphs: CRLF, CR, NEL and U+2028 end a line, U+2029 a paragraph, and spacing stays.
  assert.equal(cleanText(' a\r\nb\rc\u{85}d\u{2028}e\u{2029}f\t g\u{1}\u{202E} '), 'a\nb\nc\nd\ne\n\nf  g');
  for (const clean of [cleanLine, cleanText]) {
    // Unpaired surrogates become U+FFFD; a valid pair stays one character, even next to a lone half.
    assert.equal(clean('a\u{D800}b\u{DC00}c'), 'a\u{FFFD}b\u{FFFD}c');
    assert.equal(clean('\u{DC00}\u{D800}'), '\u{FFFD}\u{FFFD}', 'a pair in the wrong order is two lone halves');
    assert.equal(clean('\u{D83D}\u{D83D}\u{DE00}'), '\u{FFFD}\u{1F600}');
    assert.equal(clean('ok \u{1F600}'), 'ok \u{1F600}');
    // Anything is read as text, and normalizing twice changes nothing.
    assert.deepEqual([clean(undefined), clean(null), clean(42)], ['', '', '42']);
    const messy = ' \u{FEFF}Cafe\u{301}\t\u{202E}x\u{D800}  y\u{2028}z\u{2029}\u{85}w ';
    assert.equal(clean(clean(messy)), clean(messy));
  }
});

test('secretMessage: Thai, naming the part to remove, for a link or a text', () => {
  assert.equal(secretMessage('key=', true), 'ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (key=) กรุณาลบส่วนนั้นออกก่อนบันทึก');
  assert.equal(secretMessage('key='), 'ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (key=) กรุณาลบส่วนนั้นออกก่อนบันทึก');
  // A value that is one link, as typed with spaces around it, is a link; a sentence with a link is a text.
  assert.equal(secretProblem('  https://x.example/?token=v  '), linkMessage('token='));
  assert.equal(secretProblem('อ่านที่ https://x.example/?token=v'), textMessage('token='));
});

test('paragraphsSecretProblem: a bio or teaching is checked as typed and as the HTML that would be stored', () => {
  // src/text.js re-exports the HTML generation, so the UI and the Worker build the same HTML.
  assert.equal(text.textToParagraphs, textToParagraphs);
  assert.equal(text.escapeHtml, escapeHtml);
  assert.equal(textToParagraphs("ท่านว่า 'คำ'\n\nย่อหน้าสอง"), '<p>ท่านว่า &#39;คำ&#39;</p>\n<p>ย่อหน้าสอง</p>');
  // In that HTML a quote or < > becomes an entity ending in ";", so a name right after it reads as
  // a parameter: the text passes secretProblem, but the stored HTML would not.
  for (const [bio, part] of [["ท่านว่า 'token=abc'", 'token='], ['เขียนว่า "api_key=abc"', 'api_key='], ['ดู <key=abc>', 'key=']]) {
    assert.equal(secretProblem(bio), null, bio);
    assert.equal(secretProblem(textToParagraphs(bio)), textMessage(part), bio);
    assert.equal(paragraphsSecretProblem(bio), textMessage(part), bio);
  }
  // What the text itself shows comes first, with the message for a link when the text is one.
  assert.equal(paragraphsSecretProblem('https://x.example/?token=v'), linkMessage('token='));
  assert.equal(paragraphsSecretProblem('ย่อหน้าแรก\n\nอ่าน https://x.example/?key=v'), textMessage('key='));
  for (const fine of ["ท่านว่า 'คำสอน' และ \"ธรรม\"", "ท่านว่า 'token' = คำ", '', undefined]) {
    assert.equal(paragraphsSecretProblem(fine), null, String(fine));
  }
});

test('reservedIdProblem: element ids of academic.html', () => {
  for (const id of ['main', 'site-header', 'site-footer', 'site-nav', 'site-toast', 'academic-list', 'paper-0-title', 'paper-99-title']) {
    assert.equal(reservedIdProblem(id, 'academic'), RULE_MESSAGES.idReserved, id);
  }
  for (const id of ['jmcr-9-3-836', 'paper-x-title', 'mainly']) assert.equal(reservedIdProblem(id, 'academic'), null, id);
  assert.equal(reservedIdProblem('site-toast', 'teachers'), null);
  assert.equal(reservedIdProblem('main', '__proto__'), null);
});

test('reservedIdProblem: element ids of journals.html, the club journal\'s parts among them', () => {
  const reserved = ['main', 'site-header', 'site-footer', 'site-nav', 'site-toast', 'journal-list', 'journal-0-title',
    'journal-12-title', 'latest', 'all-issues', 'academic-journals', 'cj-hero', 'cj-year-2', 'cj-x'];
  for (const id of reserved) assert.equal(reservedIdProblem(id, 'journals'), RULE_MESSAGES.idReserved, id);
  const free = ['jmcr', 'jgsr', 'latest-1', 'all-issue', 'cjx', 'x-cj-y', 'journal-x-title', 'journal-1-titles', 'academic-list'];
  for (const id of free) assert.equal(reservedIdProblem(id, 'journals'), null, id);
  // The club journal's parts are journals.html's only.
  for (const id of ['latest', 'cj-x', 'journal-list']) assert.equal(reservedIdProblem(id, 'academic'), null, id);
});

test('the editor UI and the Worker use this one module', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const ui = read('../public/app.js');
  const diff = read('../public/form-diff.js');
  const server = read('../src/validate.js');
  const html = read('../src/text.js');
  const app = read('../src/app.js');
  assert.ok(ui.includes("from './rules.js'"), 'public/app.js imports ./rules.js');
  assert.ok(diff.includes("import { articleBodyKey, cleanLine, cleanText, textSlotClean } from './rules.js';"), 'public/form-diff.js reads text through ./rules.js');
  assert.ok(server.includes("from '../public/rules.js'"), 'src/validate.js imports ../public/rules.js');
  assert.match(server, /import \{[^}]*\bcleanLine, cleanText\b[^}]*\} from '\.\.\/public\/rules\.js';/, 'the Worker normalizes with them');
  assert.ok(html.includes("export { articleTextToHtml, escapeHtml, textToParagraphs } from '../public/rules.js';"), 'src/text.js re-exports the HTML generation');
  assert.ok(app.includes("import { HOME_BANNER, TEXT_KINDS, bannerSmallHeight, cleanLine, linkedFrom } from '../public/rules.js';"),
    'src/app.js imports cleanLine, linkedFrom and the banner rules');
  assert.match(app, /function cleanNote\(value\) \{[^}]*const note = cleanLine\(value\);/, 'the photo note is a single-line field');
  // A changed bio or teaching is checked by the same function on both sides (as typed and as HTML).
  assert.match(ui, /case 'paragraphs': \{[\s\S]*?paragraphsSecretProblem\(text\)[\s\S]*?break;/, 'the UI checks bio HTML');
  assert.match(server, /const secret = paragraphsSecretProblem\(text\);/, 'the Worker checks bio HTML');
  // So is an article body: both sides take the same steps with one function (articleBodyCheck), and
  // the UI's counter measures as the Worker does.
  assert.match(ui, /case 'article': \{[^}]*const result = articleBodyCheck\(cleanText\(value\), storedText, \{ max: spec\.max, partMax: spec\.paraMax \}\);[\s\S]*?break;/, 'the UI checks article bodies');
  assert.match(server, /const result = articleBodyCheck\(text, storedText, \{ max: LIMITS\.textTotal, partMax: LIMITS\.paragraph \}\);/, 'the Worker checks article bodies');
  // Both read the stored body the same way: a body that holds something but no text is kept.
  assert.match(ui, /case 'article': \{[^}]*const storedText = this\.item \? articleStoredText\(stored\(key\), this\.item\[spec\.markupKey\] === true\) : null;/, 'the UI reads the stored body');
  assert.match(server, /const read = typeof stored === 'string' \? articleHtmlToText\(stored\) : null;\s*const storedText = read \? articleStoredText\(read\.text, read\.hasMarkup\) : null;/, 'the Worker reads the stored body');
  assert.match(ui, /function updateCounter\([^)]*\) \{[^}]*articleTextLength\(cleanText\(value\)\)/, 'the counter measures an article body as the Worker does');
  const shared = /(?:function|const) (?:urlProblem|cleanLine|cleanText|escapeHtml|textToParagraphs|paragraphsSecretProblem|articleTextToHtml|articleBodyKey|articleLongestPart|articleSecretProblem|articleBodyCheck|articleStoredText|articleCanonicalText|articleTextLength|articleBlocks|inlineHtml)\b/;
  for (const [name, source] of [['public/app.js', ui], ['public/form-diff.js', diff], ['src/validate.js', server], ['src/text.js', html], ['src/app.js', app]]) {
    assert.ok(!shared.test(source), `${name}: no second copy of a shared rule`);
  }
  // The UI must load in Safari before 16.4, which cannot parse a lookbehind assertion.
  for (const name of ['app.js', 'form-diff.js', 'rules.js']) {
    assert.ok(!/\(\?<[=!]/.test(read(`../public/${name}`)), `public/${name}: no lookbehind`);
  }
});

test('a radio offers a stored value that is no option exactly where the Worker keeps one (keepStored, choiceField)', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const ui = read('../public/app.js');
  const server = read('../src/validate.js');
  const block = (source, start) => {
    const at = source.indexOf(start);
    assert.ok(at >= 0, start);
    return source.slice(at, source.indexOf('\n}', at));
  };
  const kinds = [['TEACHER', 'teacher'], ['ACADEMIC', 'academic'], ['CLUB_JOURNAL', 'clubJournal'], ['JOURNAL', 'journal'],
    ['MEDIA', 'media'], ['ACTIVITY', 'activity'], ['ARTICLE', 'article'], ['TEACHING', 'teaching']];
  for (const [fields, rules] of kinds) {
    const radios = block(ui, `const ${fields}_FIELDS = {`);
    const kept = [...radios.matchAll(/\n {2}(\w+): \{\n {4}type: 'radio',[^\n]*\bkeepStored: true/g)].map((m) => m[1]);
    const choices = [...block(server, `function ${rules}Rules(`).matchAll(/choiceField\(c, input, '(\w+)'/g)].map((m) => m[1]);
    assert.deepEqual(kept.sort(), choices.sort(), fields);
  }
  assert.equal((ui.match(/\bkeepStored: true/g) || []).length, 4, 'club journal months, media type, activity status and article topic');
});

test('every textarea height the form uses has its CSS rule', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const ui = read('../public/app.js');
  const css = read('../public/app.css');
  const rows = new Set([2, ...[...ui.matchAll(/\brows: (\d+)/g)].map((m) => Number(m[1]))]);
  assert.ok(rows.size > 4);
  for (const n of rows) assert.match(css, new RegExp(`textarea\\.input\\.ta-${n} \\{ min-height: `), `rows: ${n}`);
  assert.match(ui, /class: `input ta-\$\{rows\}`/, 'the class the rules match');
});
