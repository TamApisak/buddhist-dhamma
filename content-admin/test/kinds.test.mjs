// The content kinds added on 5 Dec 2026 after teachers and academic (journals, media, activities,
// articles, teachings): their validators, the article body text form, the shared link rules, and
// the API end to end through createApp with the fakes.
//
// Like content-files.test.mjs, the round trips run on test/fixtures/ (frozen copies of the files as
// converted on 5 Dec 2026), never on the live content, so an editor's change cannot block a deploy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { KINDS, KEY_ORDER, entryHash, parseContentFile, serializeContentFile } from '../src/codec.js';
import { articleHtmlToText, articleTextToHtml } from '../src/text.js';
import {
  validateActivity, validateArticle, validateJournal, validateMedia, validateTeaching,
} from '../src/validate.js';
import { ARTICLE_TOPICS, sitePathProblem, youtubeIdOf } from '../public/rules.js';
import { saveProblems } from '../tools/content-format.mjs';
import { createDevAccess } from '../dev/dev-access.mjs';
import { createFakeAudit } from '../dev/fake-audit.mjs';
import { createFakeGitHub } from '../dev/fake-github.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const fixture = (kind) => readFileSync(fileURLToPath(new URL(`./fixtures/${kind}.js`, import.meta.url)), 'utf8');
const NEW_KINDS = ['journals', 'media', 'activities', 'articles', 'teachings'];
const create = (id) => ({ isCreate: true, id });

// ---------------------------------------------------------------- the converted content

test('every entry as converted on 5 Dec 2026 saves unchanged through the admin', () => {
  for (const kind of NEW_KINDS) {
    const { global } = KINDS[kind];
    const { items } = parseContentFile(fixture(kind), global);
    assert.ok(items.length > 0, `${kind} has entries`);
    assert.deepEqual(saveProblems(global, items), [], kind);
  }
});

test('content/site.js topics are the article topics the admin offers', () => {
  const site = readFileSync(REPO_ROOT + 'content/site.js', 'utf8');
  const m = /topics:\s*(\[[^\]]*\])/.exec(site);
  assert.ok(m, 'site.js has topics');
  assert.deepEqual(JSON.parse(m[1]), [...ARTICLE_TOPICS]);
});

// ---------------------------------------------------------------- shared rules

test('youtubeIdOf takes the video id from YouTube links only', () => {
  const id = 'Ab3_d-F7h9K';
  for (const link of [id, `https://www.youtube.com/watch?v=${id}`, `https://youtu.be/${id}?si=x`,
    `https://m.youtube.com/watch?v=${id}&t=30`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`]) {
    assert.equal(youtubeIdOf(link), id, link);
  }
  for (const bad of ['', 'abc', `http://www.youtube.com/watch?v=${id}`, `https://example.com/watch?v=${id}`,
    'https://www.youtube.com/watch?v=short', `https://youtube.com.evil.example/watch?v=${id}`]) {
    assert.equal(youtubeIdOf(bad), null, bad);
  }
});

test('sitePathProblem allows a page of this site with an anchor or query, nothing else', () => {
  for (const ok of ['academic.html', 'academic.html#jmcr-9-3-836', 'teacher.html?id=luangpu-mun']) assert.equal(sitePathProblem(ok), null, ok);
  for (const bad of ['javascript:alert(1)', '/academic.html', '//evil.example/a.html', 'a.html#x y', 'data:text/html,x', 'academic.htm']) {
    assert.ok(sitePathProblem(bad), bad);
  }
});

// ---------------------------------------------------------------- article bodies

test('article text becomes escaped HTML with headings, lists, quotes and bold', () => {
  const text = [
    'ย่อหน้าแรก <script>alert(1)</script>\nบรรทัดต่อ',
    '## หัวข้อ **สำคัญ**',
    '### หัวข้อย่อย',
    '- หนึ่ง\n- สอง',
    '1. ก\n2. ข',
    '> บาลี: สพฺพปาปสฺส อกรณํ\n> การไม่ทำบาปทั้งปวง\n> — ธรรมบท คาถาที่ 183',
  ].join('\n\n');
  const html = articleTextToHtml(text);
  assert.equal(html, [
    '<p>ย่อหน้าแรก &lt;script&gt;alert(1)&lt;/script&gt; บรรทัดต่อ</p>',
    '<h2>หัวข้อ <strong>สำคัญ</strong></h2>',
    '<h3>หัวข้อย่อย</h3>',
    '<ul>\n<li>หนึ่ง</li>\n<li>สอง</li>\n</ul>',
    '<ol>\n<li>ก</li>\n<li>ข</li>\n</ol>',
    '<blockquote><p class="pali">สพฺพปาปสฺส อกรณํ</p><p>การไม่ทำบาปทั้งปวง</p><cite>ธรรมบท คาถาที่ 183</cite></blockquote>',
  ].join('\n'));
  const back = articleHtmlToText(html);
  assert.equal(back.hasMarkup, false);
  assert.equal(articleTextToHtml(back.text), html, 'the text form round-trips');
});

test('articleHtmlToText flags markup the text form cannot hold', () => {
  assert.equal(articleHtmlToText('<p>a <em>b</em></p>').hasMarkup, true);
  assert.equal(articleHtmlToText('<p class="x">a</p>').hasMarkup, true);
  assert.equal(articleHtmlToText('<div>a</div>').hasMarkup, true);
  assert.equal(articleHtmlToText('<p>a <strong>b</strong></p>').hasMarkup, false);
  assert.equal(articleHtmlToText('<p>a &amp; b &lt;c&gt;</p>').text, 'a & b <c>');
});

// ---------------------------------------------------------------- validators

test('journals: related links are this site\'s pages (href) or https links (url)', () => {
  const r = validateJournal({
    name: 'วารสาร',
    related: [{ title: 'บทความ', link: 'academic.html#jmcr-1' }, { title: 'ภายนอก', link: 'https://example.org/a' }, { title: '', link: '' }],
    links: [{ label: 'คำแนะนำผู้เขียน', url: 'https://example.org/guide' }],
    checked: '2026-12-05',
  }, create('jx'.padEnd(4, 'x')));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.deepEqual(r.value.related, [{ title: 'บทความ', href: 'academic.html#jmcr-1' }, { title: 'ภายนอก', url: 'https://example.org/a' }]);
  const bad = validateJournal({ name: 'ว', related: [{ title: 'x', link: 'javascript:alert(1)' }], links: [{ label: 'l' }] }, create('jour'));
  assert.equal(bad.ok, false);
  assert.ok(bad.fields['related.0.link']);
  assert.ok(bad.fields['links.0.url']);
  assert.ok(validateJournal({ name: '' }, create('jour')).fields.name);
  assert.ok(validateJournal({ name: 'ว' }, create('journal-list')).fields.id, 'a reserved element id');
});

test('media: a YouTube link is stored as its id; a new item gets src, poster null and sample false', () => {
  const r = validateMedia({ type: 'video', title: 'ธรรมเทศนา', youtubeId: 'https://youtu.be/Ab3_d-F7h9K', duration: '' }, create('desana-1'));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.equal(r.value.youtubeId, 'Ab3_d-F7h9K');
  assert.equal(r.value.src, null);
  assert.equal(r.value.sample, false);
  assert.equal('duration' in r.value, false, 'an empty optional field is not added');
  const bad = validateMedia({ type: 'film', title: '', youtubeId: 'https://example.com/v' }, create('desana-1'));
  assert.deepEqual(Object.keys(bad.fields).sort(), ['title', 'type', 'youtubeId']);
  assert.ok(validateMedia({ type: 'audio', title: 't', youtubeId: '' }, create('desana-1')).fields.youtubeId, 'a link is needed');
  const own = { id: 'own-file', type: 'audio', title: 't', youtubeId: null, src: 'assets/media/a.mp3', poster: null, sample: false };
  assert.equal(validateMedia({ type: 'audio', title: 't', youtubeId: '' }, { existing: own, id: 'own-file' }).ok, true,
    'an item that plays its own file needs no YouTube link');
});

test('activities: status auto is stored as null, the end date cannot come first, empties stay null', () => {
  const r = validateActivity({ title: 'ภาวนา', date: '2027-01-15', endDate: '', status: 'auto', link: '' }, create('2027-01-15-bhavana'));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.equal(r.value.status, null);
  assert.equal(r.value.image, null);
  assert.equal(r.value.sample, false);
  const stored = { ...r.value, endDate: null, time: '9.00 น.', link: null };
  const kept = validateActivity({ title: 'ภาวนา', date: '2027-01-15', endDate: '', time: '', status: 'past', link: '' },
    { existing: stored, id: stored.id });
  assert.equal(kept.ok, true);
  assert.equal(kept.value.time, null, 'emptied to null, as the file writes it');
  assert.equal(kept.value.endDate, null);
  assert.equal(kept.value.status, 'past');
  const bad = validateActivity({ title: 'x', date: '2027-01-15', endDate: '2027-01-14', status: 'soon' }, create('act-1'));
  assert.ok(bad.fields.endDate);
  assert.ok(bad.fields.status);
  assert.ok(validateActivity({ title: 'x', date: '', status: 'auto' }, create('act-1')).fields.date);
});

test('articles: the topic is one of the site\'s topics, the body is built from the text', () => {
  const input = {
    title: 'ชื่อ', topic: ARTICLE_TOPICS[1], excerpt: 'คำโปรย', date: '2026-12-05',
    bodyText: 'ย่อหน้า\n\n## หัวข้อ', tags: ['สมาธิ', ''], sources: [], teacher: '',
  };
  const r = validateArticle(input, create('new-article'));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.equal(r.value.body, '<p>ย่อหน้า</p>\n<h2>หัวข้อ</h2>');
  assert.deepEqual(r.value.tags, ['สมาธิ']);
  assert.equal(r.value.featured, false);
  const keys = Object.keys(r.value);
  assert.deepEqual(keys, KEY_ORDER.articles.filter((k) => keys.includes(k)));
  const bad = validateArticle({ ...input, topic: 'อื่น ๆ', bodyText: '', excerpt: '' }, create('new-article'));
  assert.deepEqual(Object.keys(bad.fields).sort(), ['bodyText', 'excerpt', 'topic']);
  // The stored HTML is kept when the text says the same (here: quotes the builder would escape).
  const stored = { ...r.value, body: '<p>เขาว่า "ดี"</p>' };
  const same = validateArticle({ ...input, bodyText: 'เขาว่า "ดี"' }, { existing: stored, id: stored.id });
  assert.equal(same.value.body, '<p>เขาว่า "ดี"</p>');
});

test('teachings: pali, Thai and source are required', () => {
  assert.equal(validateTeaching({ pali: 'ป', thai: 'ท', source: 'ธรรมบท' }, create('dhp-1')).ok, true);
  assert.deepEqual(Object.keys(validateTeaching({}, create('dhp-1')).fields).sort(), ['pali', 'source', 'thai']);
});

// ---------------------------------------------------------------- API

const TEAM = 'kammathan-kinds-test.cloudflareaccess.com';
const AUD = 'kinds-test-audience-tag';
const ORIGIN = 'https://admin.kammathanclub.com';
const EDITOR = 'editor@example.com';
const access = createDevAccess({ teamDomain: TEAM, audience: AUD });

async function harness() {
  const files = {};
  for (const kind of NEW_KINDS) files[KINDS[kind].path] = fixture(kind);
  files['content/teachers.js'] = serializeContentFile('/* t */', 'TEACHERS', []);
  files['content/academic.js'] = serializeContentFile('/* a */', 'ACADEMIC', []);
  const gh = await createFakeGitHub({ owner: 'TamApisak', repo: 'buddhist-dhamma', branch: 'main', files });
  // The clock moves on a second per request, so history entries never share a time.
  let nowMs = Date.UTC(2026, 11, 5, 6, 0, 0);
  const now = () => nowMs;
  const fetchImpl = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith(`https://${TEAM}/`)) return access.jwksFetch(input, init);
    return gh.fetch(input, init);
  };
  const audit = createFakeAudit({ now });
  const app = createApp({
    env: {
      GITHUB_OWNER: 'TamApisak', GITHUB_REPO: 'buddhist-dhamma', GITHUB_BRANCH: 'main', SITE_URL: 'https://kammathanclub.com',
      ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, REPO_TOKEN: 'test-token-for-the-fake', EDITOR_EMAILS: EDITOR,
      ASSETS: { fetch: async () => new Response('ui') },
    },
    fetchImpl, now, audit,
  });
  const call = async (method, path, body) => {
    nowMs += 1000;
    const headers = new Headers({ 'cf-access-jwt-assertion': await access.sign({ email: EDITOR }, { nowMs: now() }) });
    if (method !== 'GET') {
      headers.set('x-content-admin', '1');
      headers.set('content-type', 'application/json');
      headers.set('origin', ORIGIN);
      headers.set('sec-fetch-site', 'same-origin');
    }
    const res = await app.fetch(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, data: await res.json() };
  };
  const items = async (kind) => parseContentFile(await gh.readText(KINDS[kind].path), KINDS[kind].global).items;
  return { call, items, gh };
}

test('API: every new kind lists, and an unchanged save of every entry commits nothing', async () => {
  const h = await harness();
  for (const kind of NEW_KINDS) {
    const res = await h.call('GET', `/api/${kind}`);
    assert.equal(res.status, 200, kind);
    for (const view of res.data.items) {
      const { hash, ...item } = view;
      const put = await h.call('PUT', `/api/${kind}/${view.id}`, { baseHash: hash, item });
      assert.equal(put.status, 200, `${kind}/${view.id}: ${JSON.stringify(put.data)}`);
      assert.equal(put.data.commitUrl, null, `${kind}/${view.id} is unchanged`);
    }
  }
});

test('API: views map stored values to the form (activity status, journal links, article text)', async () => {
  const h = await harness();
  const activity = (await h.call('GET', '/api/activities')).data.items[0];
  assert.equal(activity.status, 'auto');
  const journal = (await h.call('GET', '/api/journals')).data.items[0];
  assert.ok(journal.related.every((r) => typeof r.link === 'string' && !('href' in r) && !('url' in r)));
  const article = (await h.call('GET', '/api/articles')).data.items[0];
  assert.equal('body' in article, false);
  assert.equal(typeof article.bodyText, 'string');
  assert.equal(article.bodyHasMarkup, false);
});

test('API: new media goes first, a new journal last; history names the kind', async () => {
  const h = await harness();
  const media = await h.call('PUT', '/api/media/test-desana', {
    baseHash: null,
    item: { id: 'test-desana', type: 'audio', title: 'ทดสอบ', youtubeId: 'https://www.youtube.com/watch?v=Ab3_d-F7h9K', src: 'x.mp3', sample: true },
  });
  assert.equal(media.status, 200, JSON.stringify(media.data));
  const first = (await h.items('media'))[0];
  assert.equal(first.id, 'test-desana');
  assert.equal(first.src, null, 'src is not an input');
  assert.equal(first.sample, false, 'sample is not an input');
  assert.equal(media.data.item.hash, await entryHash(first));

  const journal = await h.call('PUT', '/api/journals/test-journal', { baseHash: null, item: { name: 'วารสารทดสอบ' } });
  assert.equal(journal.status, 200, JSON.stringify(journal.data));
  assert.equal((await h.items('journals')).at(-1).id, 'test-journal');

  const removed = await h.call('DELETE', '/api/journals/test-journal', { baseHash: journal.data.item.hash });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  const history = (await h.call('GET', '/api/history')).data.items;
  assert.deepEqual(history.map((e) => `${e.kind}:${e.action}`), ['journals:delete', 'journals:create', 'media:create']);
});

test('API: an article saved with new text gets HTML built from escaped text', async () => {
  const h = await harness();
  const view = (await h.call('GET', '/api/articles')).data.items[0];
  const { hash, ...item } = view;
  const res = await h.call('PUT', `/api/articles/${view.id}`, { baseHash: hash, item: { ...item, bodyText: 'ใหม่ <img src=x onerror=alert(1)>\n\n- ก' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const stored = (await h.items('articles')).find((a) => a.id === view.id);
  assert.equal(stored.body, '<p>ใหม่ &lt;img src=x onerror=alert(1)&gt;</p>\n<ul>\n<li>ก</li>\n</ul>');
});
