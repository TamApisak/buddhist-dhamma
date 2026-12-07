// Tests for src/github.js against dev/fake-github.mjs (DESIGN.md §10).
// No real token is used: the fake accepts the dummy string below.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import { createFakeGitHub } from '../dev/fake-github.mjs';
import { FormatError } from '../src/codec.js';
import { ConflictError, createRepoClient, GitHubError } from '../src/github.js';
import { ValidationError } from '../src/validate.js';

const OWNER = 'TamApisak';
const REPO = 'buddhist-dhamma';
const BRANCH = 'main';
const TOKEN = 'test-token-for-the-fake';
const TEACHERS = 'content/teachers.js';
const LONG_TEXT = '/* หัวไฟล์ */\nwindow.TEACHERS = ' + JSON.stringify([{ id: 'luangpu-mun', bio: 'ก'.repeat(300) }], null, 2) + ';\n';

function setup({ files = { [TEACHERS]: LONG_TEXT }, client = {}, fake = {} } = {}) {
  const gh = createFakeGitHub({ owner: OWNER, repo: REPO, branch: BRANCH, files, token: TOKEN, ...fake });
  const repo = createRepoClient({ token: TOKEN, owner: OWNER, repo: REPO, branch: BRANCH, fetchImpl: gh.fetch, retryDelayMs: 5, ...client });
  return { gh, repo };
}

const gitBlobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const line = (r) => `${r.method} ${r.relPath}${r.query}`;
const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));

/** A plan that appends a marker to the teachers file. */
const appendPlan = (marker) => async ({ readAt }) => {
  const file = await readAt(TEACHERS);
  return { files: [{ path: TEACHERS, text: file.text + marker }], result: marker };
};

/** A failNext matcher for the ref update that also runs `then` 10 ms later (another writer). */
const onPatch = (then) => (method, relPath) => {
  if (method !== 'PATCH' || !relPath.startsWith('/git/refs/')) return false;
  setTimeout(then, 10);
  return true;
};

/** `count` other writers commit, one after the other. */
function commitOthers(gh, count) {
  for (let i = 1; i <= count; i++) gh.commitDirect(`notes/${i}.md`, `${i}\n`, `Another writer ${i}`);
}

async function rejectsWith(promise, code, githubStatus) {
  const err = await promise.then(
    () => assert.fail('should reject'),
    (e) => e,
  );
  assert.ok(err instanceof GitHubError, `expected GitHubError, got ${err && err.name}: ${err && err.message}`);
  assert.equal(err.code, code);
  assert.equal(err.status, { conflict: 409, busy: 503 }[code] ?? 502);
  if (githubStatus !== undefined) assert.equal(err.githubStatus, githubStatus);
  assert.ok(!err.message.includes(TOKEN), 'the token never appears in an error');
  return err;
}

// ---------------------------------------------------------------- reading

describe('readFile', () => {
  test('returns the text and the git blob sha, decoding base64 with newlines', async () => {
    const { gh, repo } = setup();
    const file = await repo.readFile(TEACHERS);
    assert.equal(file.text, LONG_TEXT);
    assert.equal(file.blobSha, gitBlobSha(new TextEncoder().encode(LONG_TEXT)));
    const [request] = gh.requests();
    assert.equal(line(request), `GET /contents/${TEACHERS}?ref=main`);
  });

  test('returns null for a missing file', async () => {
    const { repo } = setup();
    assert.equal(await repo.readFile('content/none.js'), null);
  });

  test('decodes UTF-8 fatally: invalid bytes are a FormatError', async () => {
    const { repo } = setup({ files: { [TEACHERS]: new Uint8Array([0x2f, 0x2a, 0xff, 0xfe, 0x2a, 0x2f]) } });
    await assert.rejects(repo.readFile(TEACHERS), FormatError);
  });

  test('a file over 1 MB is read through the folder listing and the blob API', async () => {
    const big = '/* x */\nwindow.TEACHERS = ' + JSON.stringify([{ id: 'big', bio: 'ข'.repeat(400000) }]) + ';\n';
    const { gh, repo } = setup({ files: { [TEACHERS]: big, 'content/other.js': 'x' } });
    const file = await repo.readFile(TEACHERS);
    assert.equal(file.text, big);
    assert.equal(file.blobSha, gitBlobSha(new TextEncoder().encode(big)));
    assert.deepEqual(gh.requests().map(line), [
      `GET /contents/${TEACHERS}?ref=main`,
      'GET /contents/content?ref=main',
      `GET /git/blobs/${file.blobSha}`,
    ]);
  });

  test('a binary file of several MB decodes in full (the base64 check never overflows)', async () => {
    const size = 5 * 1024 * 1024;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const path = 'assets/images/teachers/big.jpg';
    const { repo } = setup({ files: { [TEACHERS]: LONG_TEXT, [path]: bytes } });
    let read = null;
    await repo.commitChanges({
      message: 'm',
      apply: async ({ readAt }) => {
        read = await readAt(path, { binary: true });
        return { files: [{ path: TEACHERS, text: LONG_TEXT + '\n' }] };
      },
    });
    assert.equal(read.bytes.length, size);
    assert.deepEqual(read.bytes, bytes);
    assert.equal(read.blobSha, gitBlobSha(bytes));
  });

  test('a branch that does not exist is a setup error, not a missing file', async () => {
    const { repo } = setup({ client: { branch: 'no-such-branch' } });
    await rejectsWith(repo.readFile(TEACHERS), 'github_auth', 404);
  });

  test('every request carries the GitHub headers and cache: no-store', async () => {
    const { gh, repo } = setup();
    await repo.readFile(TEACHERS);
    await repo.commitChanges({ message: '[content-admin] ทดสอบ', apply: appendPlan('\n') });
    const requests = gh.requests();
    assert.ok(requests.length >= 7);
    for (const r of requests) {
      assert.equal(r.headers.authorization, `Bearer ${TOKEN}`);
      assert.equal(r.headers.accept, 'application/vnd.github+json');
      assert.equal(r.headers['x-github-api-version'], '2022-11-28');
      assert.equal(r.headers['user-agent'], 'kammathan-content-admin');
      assert.equal(r.cache, 'no-store');
      assert.equal(r.url.startsWith('https://api.github.com/repos/TamApisak/buddhist-dhamma/'), true);
      if (r.method !== 'GET') assert.equal(r.headers['content-type'], 'application/json');
    }
    const custom = setup({ client: { userAgent: 'my-agent/1' } });
    await custom.repo.readFile(TEACHERS);
    assert.equal(custom.gh.requests()[0].headers['user-agent'], 'my-agent/1');
  });

  test('settings are checked before anything is sent', async () => {
    for (const client of [{ token: '' }, { token: '   ' }, { token: undefined }, { token: 'two words' }, { owner: 'a/b' },
      { owner: '' }, { repo: '..' }, { repo: 'x?y' }, { branch: '../main' }, { branch: 'main.lock' }, { branch: '' }]) {
      const { gh, repo } = setup({ client });
      await rejectsWith(repo.readFile(TEACHERS), 'github_auth');
      await rejectsWith(repo.commitChanges({ message: 'm', apply: appendPlan('x') }), 'github_auth');
      assert.equal(gh.requests().length, 0, JSON.stringify(client));
    }
    // A token pasted with a trailing newline still works.
    const { repo } = setup({ client: { token: ` ${TOKEN}\n` } });
    assert.equal((await repo.readFile(TEACHERS)).text, LONG_TEXT);
  });

  test('paths are checked: no traversal, absolute paths, backslashes or controls', async () => {
    const { gh, repo } = setup();
    for (const path of ['../x', 'content/../x', '/content/x', 'content//x', 'content/', 'a\\b', 'a\x00b', '', './x', 7]) {
      await assert.rejects(repo.readFile(path), TypeError, String(path));
    }
    assert.equal(gh.requests().length, 0);
  });
});

// ---------------------------------------------------------------- committing

describe('commitChanges', () => {
  test('runs the full sequence and writes one commit with text, binary and delete changes', async () => {
    const oldPhoto = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const newPhoto = new Uint8Array(Array.from({ length: 256 }, (_, i) => i));
    const { gh, repo } = setup({ files: { [TEACHERS]: LONG_TEXT, 'assets/images/teachers/luangpu-mun-1.jpg': oldPhoto } });
    const startHead = gh.headSha();
    const startTree = (await (await gh.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/git/commits/${startHead}`, {
      headers: { authorization: `Bearer ${TOKEN}`, 'user-agent': 't' },
    })).json()).tree.sha;
    gh.clearRequests();

    let seen;
    const out = await repo.commitChanges({
      message: '[content-admin] เปลี่ยนรูปครูบาอาจารย์: luangpu-mun',
      apply: async ({ readAt, headSha, attempt }) => {
        const file = await readAt(TEACHERS);
        const photo = await readAt('assets/images/teachers/luangpu-mun-1.jpg', { binary: true });
        seen = { headSha, attempt, photo, missing: await readAt('assets/images/teachers/none.jpg') };
        return {
          files: [
            { path: TEACHERS, text: file.text.replace('luangpu-mun', 'luangpu-mun-x') },
            { path: 'assets/images/teachers/luangpu-mun-2.png', base64: toBase64(newPhoto) },
            { path: 'assets/images/teachers/luangpu-mun-1.jpg', delete: true },
          ],
          result: { ok: 1 },
        };
      },
    });

    assert.equal(seen.headSha, startHead);
    assert.equal(seen.attempt, 1);
    assert.deepEqual(seen.photo, { bytes: oldPhoto, blobSha: gitBlobSha(oldPhoto) });
    assert.equal(seen.missing, null);

    const requests = gh.requests();
    assert.deepEqual(requests.map(line), [
      'GET /git/ref/heads/main',
      `GET /git/commits/${startHead}`,
      `GET /contents/${TEACHERS}?ref=${startHead}`,
      `GET /contents/assets/images/teachers/luangpu-mun-1.jpg?ref=${startHead}`,
      `GET /contents/assets/images/teachers/none.jpg?ref=${startHead}`,
      'POST /git/blobs',
      'POST /git/trees',
      'POST /git/commits',
      'PATCH /git/refs/heads/main',
    ]);
    const [blobReq, treeReq, commitReq, refReq] = requests.slice(5);
    assert.deepEqual(blobReq.body, { content: toBase64(newPhoto), encoding: 'base64' });
    assert.deepEqual(treeReq.body, {
      base_tree: startTree,
      tree: [
        { path: TEACHERS, mode: '100644', type: 'blob', content: LONG_TEXT.replace('luangpu-mun', 'luangpu-mun-x') },
        { path: 'assets/images/teachers/luangpu-mun-2.png', mode: '100644', type: 'blob', sha: gitBlobSha(newPhoto) },
        { path: 'assets/images/teachers/luangpu-mun-1.jpg', mode: '100644', type: 'blob', sha: null },
      ],
    });
    assert.deepEqual(Object.keys(commitReq.body).sort(), ['message', 'parents', 'tree'], 'no author or committer');
    assert.equal(commitReq.body.message, '[content-admin] เปลี่ยนรูปครูบาอาจารย์: luangpu-mun');
    assert.deepEqual(commitReq.body.parents, [startHead]);
    assert.deepEqual(refReq.body, { sha: out.commitSha, force: false });

    assert.equal(out.commitSha, gh.headSha());
    assert.equal(out.commitUrl, `https://github.com/TamApisak/buddhist-dhamma/commit/${out.commitSha}`);
    assert.deepEqual(out.result, { ok: 1 });

    const [latest, previous] = gh.commits();
    assert.equal(gh.commits().length, 2, 'exactly one new commit');
    assert.equal(previous.sha, startHead);
    assert.deepEqual(latest.added, ['assets/images/teachers/luangpu-mun-2.png']);
    assert.deepEqual(latest.modified, [TEACHERS]);
    assert.deepEqual(latest.deleted, ['assets/images/teachers/luangpu-mun-1.jpg']);
    assert.equal(latest.author, null);
    assert.equal(latest.committer, null);
    assert.deepEqual(gh.readBytes('assets/images/teachers/luangpu-mun-2.png'), newPhoto);
    assert.equal(gh.readBytes('assets/images/teachers/luangpu-mun-1.jpg'), null);
    assert.equal(gh.readText(TEACHERS), LONG_TEXT.replace('luangpu-mun', 'luangpu-mun-x'));
  });

  test('a non-fast-forward re-runs apply on the fresh content', async () => {
    const { gh, repo } = setup();
    const calls = [];
    const out = await repo.commitChanges({
      message: '[content-admin] แก้ไขประวัติครูบาอาจารย์: luangpu-mun',
      apply: async ({ readAt, headSha, attempt }) => {
        const file = await readAt(TEACHERS);
        calls.push({ attempt, headSha, text: file.text });
        // Another editor commits between our read and our write, the first time only.
        if (attempt === 1) gh.commitDirect(TEACHERS, file.text + '// อีกคนแก้\n', '[content-admin] อีกคน');
        return { files: [{ path: TEACHERS, text: file.text + '// เราแก้\n' }], result: attempt };
      },
    });
    assert.equal(calls.length, 2);
    assert.notEqual(calls[1].headSha, calls[0].headSha);
    assert.ok(calls[1].text.endsWith('// อีกคนแก้\n'), 'the second attempt sees the other commit');
    assert.equal(out.result, 2);
    assert.equal(gh.readText(TEACHERS), LONG_TEXT + '// อีกคนแก้\n// เราแก้\n', 'both changes survive');
    assert.deepEqual(gh.commits().map((c) => c.message), ['[content-admin] แก้ไขประวัติครูบาอาจารย์: luangpu-mun', '[content-admin] อีกคน', 'Initial commit']);
    const patches = gh.requests().filter((r) => r.method === 'PATCH');
    assert.equal(patches.length, 2);
  });

  test('an injected non-fast-forward is retried after a random pause; four in a row give up with busy', async () => {
    const once = setup({ client: { attemptDelayMs: [30, 40] } });
    let runs = 0;
    once.gh.failNext('non-fast-forward');
    const started = Date.now();
    const out = await once.repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)) });
    assert.equal(runs, 2);
    assert.ok(Date.now() - started >= 25, 'paused before the second attempt');
    assert.equal(once.gh.headSha(), out.commitSha);

    const { gh, repo } = setup();
    for (let i = 0; i < 4; i++) gh.failNext('non-fast-forward');
    let attempts = 0;
    const head = gh.headSha();
    await rejectsWith(repo.commitChanges({ message: 'm', apply: async (ctx) => (attempts++, appendPlan('!')(ctx)) }), 'busy', 422);
    assert.equal(attempts, 4);
    assert.equal(gh.headSha(), head, 'nothing was committed');

    const single = setup();
    single.gh.failNext('non-fast-forward');
    await rejectsWith(single.repo.commitChanges({ message: 'm', apply: appendPlan('!'), maxAttempts: 1 }), 'busy');
  });

  test('a ref update whose answer was lost, but which GitHub applied, succeeds once', async () => {
    for (const kinds of [['applied-then-network', 'applied-then-network'], ['applied-then-5xx', 'network'], ['applied-then-network', '5xx']]) {
      const { gh, repo } = setup();
      for (const kind of kinds) gh.failNext(kind, { on: 'PATCH /git/refs/' });
      let runs = 0;
      const out = await repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)) });
      assert.equal(gh.headSha(), out.commitSha, kinds.join(' + '));
      assert.equal(runs, 1, `${kinds.join(' + ')}: the change was not applied twice`);
      assert.equal(gh.commits().length, 2);
      assert.equal(gh.readText(TEACHERS), LONG_TEXT + '!');
    }
  });

  test('a lost answer and another commit on top during the retry pause: still one success', async () => {
    const { gh, repo } = setup({ client: { retryDelayMs: 60 } });
    gh.failNext('applied-then-network', {
      on: (method, relPath) => {
        if (method !== 'PATCH') return false;
        setTimeout(() => gh.commitDirect('README.md', 'x\n', 'Another writer'), 10);
        return true;
      },
    });
    let runs = 0;
    const out = await repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)) });
    assert.equal(runs, 1);
    assert.deepEqual(gh.commits().map((c) => c.message), ['Another writer', 'm', 'Initial commit']);
    assert.equal(gh.commits()[1].sha, out.commitSha);
    assert.equal(gh.requests().filter((r) => r.relPath.startsWith('/compare/')).length, 0, 'the head\'s parent is seen without the compare API');
  });

  test('a lost answer with several commits on top during the retry pause: the compare API finds it, still one success', async () => {
    for (const others of [2, 3]) {
      const { gh, repo } = setup({ client: { retryDelayMs: 60 } });
      // The update is carried out and its answer lost; other writers land on top before the retry
      // of the same update, which GitHub then refuses as not a fast forward.
      gh.failNext('applied-then-network', { on: onPatch(() => commitOthers(gh, others)) });
      let runs = 0;
      const out = await repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)) });
      assert.equal(runs, 1, `${others} commits on top: the change was not applied twice`);
      const history = gh.commits();
      assert.deepEqual(history.map((c) => c.message).slice(others), ['m', 'Initial commit'], `${others} commits on top`);
      assert.equal(out.commitSha, history[others].sha, 'the answer names our own commit');
      assert.equal(out.commitUrl, `https://github.com/${OWNER}/${REPO}/commit/${history[others].sha}`);
      assert.equal(out.result, '!');
      assert.equal(gh.readText(TEACHERS), LONG_TEXT + '!');
      const compares = gh.requests().filter((r) => r.relPath.startsWith('/compare/')).map(line);
      assert.deepEqual(compares, [`GET /compare/${gh.headSha()}...${out.commitSha}`], 'BASE is the branch head, HEAD our commit');
    }
  });

  test('the check after the last attempt finds a landed commit under other commits too', async () => {
    const { gh, repo } = setup({ client: { retryDelayMs: 60 } });
    gh.failNext('applied-then-network', { on: onPatch(() => commitOthers(gh, 2)) });
    let runs = 0;
    const out = await repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)), maxAttempts: 1 });
    assert.equal(runs, 1);
    assert.equal(out.commitSha, gh.commits()[2].sha);
    assert.equal(gh.commits()[2].message, 'm');
  });

  test('an unclear update that did not land, with other commits meanwhile, is applied again on the fresh head', async () => {
    // No answer to the update, twice, and GitHub never carried it out; two others land meanwhile.
    const { gh, repo } = setup({ client: { retryDelayMs: 30 } });
    gh.failNext('network', { on: onPatch(() => commitOthers(gh, 2)) });
    gh.failNext('network', { on: 'PATCH /git/refs/' });
    const heads = [];
    const out = await repo.commitChanges({ message: 'm', apply: async (ctx) => (heads.push(ctx.headSha), appendPlan('!')(ctx)) });
    assert.equal(heads.length, 2, 'applied again');
    assert.notEqual(heads[1], heads[0]);
    assert.deepEqual(gh.commits().map((c) => c.message), ['m', 'Another writer 2', 'Another writer 1', 'Initial commit']);
    assert.equal(out.commitSha, gh.headSha());
    assert.equal(gh.readText(TEACHERS), LONG_TEXT + '!', 'written once');
    assert.equal(gh.requests().filter((r) => r.relPath.startsWith('/compare/')).length, 1);
  });

  test('when the compare API cannot answer, the change is applied again on the fresh head, where apply() finds it: never written twice', async () => {
    const { gh, repo } = setup({ client: { retryDelayMs: 60 } });
    gh.failNext('applied-then-network', { on: onPatch(() => commitOthers(gh, 2)) });
    gh.failNext('5xx', { on: 'GET /compare/' });
    gh.failNext('5xx', { on: 'GET /compare/' });
    let runs = 0;
    // Like the app's apply functions, this one sees its change already stored and writes nothing.
    const stored = new ConflictError('conflict');
    const err = await repo.commitChanges({
      message: 'm',
      apply: async ({ readAt }) => {
        runs++;
        const file = await readAt(TEACHERS);
        if (file.text.endsWith('!')) throw stored;
        return { files: [{ path: TEACHERS, text: file.text + '!' }], result: '!' };
      },
    }).catch((e) => e);
    assert.equal(err, stored);
    assert.equal(runs, 2);
    assert.equal(gh.readText(TEACHERS), LONG_TEXT + '!');
    assert.equal(gh.commits().filter((c) => c.message === 'm').length, 1);
  });

  test('an update that really did not land is applied again on the next attempt', async () => {
    const { gh, repo } = setup();
    gh.failNext('5xx', { on: 'PATCH /git/refs/' });
    gh.failNext('5xx', { on: 'PATCH /git/refs/' });
    let runs = 0;
    const out = await repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)) });
    assert.equal(runs, 2);
    assert.equal(gh.headSha(), out.commitSha);
    assert.equal(gh.readText(TEACHERS), LONG_TEXT + '!');
    // GitHub down for the whole call: github_unavailable, nothing committed.
    const down = setup();
    for (let i = 0; i < 8; i++) down.gh.failNext('5xx', { on: 'PATCH /git/refs/' });
    await rejectsWith(down.repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_unavailable', 502);
    assert.equal(down.gh.commits().length, 1);
  });

  test('transient refusals are retried or reported as unavailable; rule refusals are github_auth', async () => {
    const ref = setup();
    ref.gh.failNext('422-ref');
    const out = await ref.repo.commitChanges({ message: 'm', apply: appendPlan('!') });
    assert.equal(ref.gh.headSha(), out.commitSha);
    const conflict = setup();
    conflict.gh.failNext('409', { on: 'PATCH /git/refs/' });
    assert.ok((await conflict.repo.commitChanges({ message: 'm', apply: appendPlan('!') })).commitSha);
    const tree = setup();
    tree.gh.failNext('409', { on: 'POST /git/trees' });
    await rejectsWith(tree.repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_unavailable', 409);
  });

  test('existsAt answers from the folder listing, without downloading the file', async () => {
    const photo = 'assets/images/teachers/luangpu-mun-1.jpg';
    const { gh, repo } = setup({ files: { [TEACHERS]: LONG_TEXT, [photo]: new Uint8Array(2000).fill(7) } });
    const seen = {};
    await repo.commitChanges({
      message: 'm',
      apply: async ({ existsAt }) => {
        for (const path of [photo, 'assets/images/teachers/none.jpg', 'assets/images/nothing-here/x.jpg']) seen[path] = await existsAt(path);
        await assert.rejects(existsAt('../x'), TypeError);
        return { files: [{ path: photo, delete: true }] };
      },
    });
    assert.deepEqual(Object.values(seen), [true, false, false]);
    const reads = gh.requests().filter((r) => r.method === 'GET').map((r) => r.relPath);
    assert.ok(!reads.includes(`/contents/${photo}`) && !reads.some((path) => path.startsWith('/git/blobs/')), reads.join(', '));
    assert.equal(gh.readBytes(photo), null);
  });

  test('shaAt gives the git blob id from the folder listing, without downloading the file', async () => {
    const cover = 'assets/images/journals/y2-n1-906.jpg';
    const bytes = new Uint8Array(3000).fill(9);
    const { gh, repo } = setup({ files: { [TEACHERS]: LONG_TEXT, [cover]: bytes } });
    const seen = {};
    await repo.commitChanges({
      message: 'm',
      apply: async ({ shaAt }) => {
        for (const path of [cover, 'assets/images/journals/none.jpg', 'assets/images/nothing-here/x.jpg']) seen[path] = await shaAt(path);
        await assert.rejects(shaAt('../x'), TypeError);
        return { files: [{ path: cover, delete: true }] };
      },
    });
    assert.deepEqual(Object.values(seen), [gitBlobSha(bytes), null, null]);
    const reads = gh.requests().filter((r) => r.method === 'GET').map((r) => r.relPath);
    assert.ok(!reads.includes(`/contents/${cover}`) && !reads.some((path) => path.startsWith('/git/blobs/')), reads.join(', '));
  });

  test('ConflictError, ValidationError and FormatError from apply propagate at once and are never retried', async () => {
    for (const make of [() => new ConflictError('conflict'), () => new ConflictError('exists'), () => new ConflictError('gone'),
      () => new ValidationError({ name: 'กรุณากรอกชื่อ' }), () => new FormatError('hand edited')]) {
      const { gh, repo } = setup();
      const thrown = make();
      let runs = 0;
      const err = await repo.commitChanges({ message: 'm', apply: async () => { runs++; throw thrown; } }).catch((e) => e);
      assert.equal(err, thrown);
      assert.equal(runs, 1);
      assert.deepEqual(gh.requests().map((r) => r.method), ['GET', 'GET'], 'no writes');
      assert.equal(gh.commits().length, 1);
    }
  });

  test('ConflictError codes', () => {
    for (const code of ['exists', 'gone', 'conflict']) {
      const err = new ConflictError(code);
      assert.ok(err instanceof Error);
      assert.equal(err.name, 'ConflictError');
      assert.equal(err.code, code);
      assert.equal(err.status, 409);
    }
    assert.throws(() => new ConflictError('other'), TypeError);
  });

  test('one retry after a 5xx or a network error, then github_unavailable', async () => {
    for (const kind of ['5xx', 'network']) {
      for (const on of ['', 'GET /git/ref/', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/']) {
        const { gh, repo } = setup({ client: { retryDelayMs: 20 } });
        gh.failNext(kind, { on });
        const started = Date.now();
        const out = await repo.commitChanges({ message: 'm', apply: appendPlan('!') });
        assert.equal(gh.headSha(), out.commitSha, `${kind} ${on}`);
        assert.ok(Date.now() - started >= 15, 'waited before retrying');
      }
      const { gh, repo } = setup();
      gh.failNext(kind, { on: 'POST /git/trees' });
      gh.failNext(kind, { on: 'POST /git/trees' });
      const err = await rejectsWith(repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_unavailable', kind === '5xx' ? 502 : 0);
      if (kind === 'network') assert.ok(err.cause instanceof TypeError);
      assert.equal(gh.requests().filter((r) => r.relPath === '/git/trees').length, 2, 'exactly one retry');
      assert.equal(gh.commits().length, 1);
    }
    const reading = setup();
    reading.gh.failNext('5xx');
    assert.equal((await reading.repo.readFile(TEACHERS)).text, LONG_TEXT);
  });

  test('401 and a plain 403 are github_auth, without a retry', async () => {
    for (const [kind, status] of [['401', 401], ['403', 403]]) {
      const { gh, repo } = setup();
      gh.failNext(kind);
      await rejectsWith(repo.readFile(TEACHERS), 'github_auth', status);
      assert.equal(gh.requests().length, 1);
      gh.failNext(kind, { on: 'PATCH /git/refs/' });
      await rejectsWith(repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_auth', status);
    }
    // The fake itself refuses a wrong token, as GitHub does.
    const wrong = setup({ client: { token: 'not-the-token' } });
    await rejectsWith(wrong.repo.readFile(TEACHERS), 'github_auth', 401);
  });

  test('rate limits are github_unavailable', async () => {
    for (const [kind, status] of [['403-rate', 403], ['403-secondary', 403], ['429', 429]]) {
      const { gh, repo } = setup();
      gh.failNext(kind, { on: 'POST /git/commits' });
      await rejectsWith(repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_unavailable', status);
      assert.equal(gh.requests().filter((r) => r.relPath === '/git/commits').length, 1, 'no retry on a rate limit');
    }
  });

  test('404 on the ref or the commit, and a branch-protection refusal, are github_auth', async () => {
    const noBranch = setup({ client: { branch: 'gone' } });
    await rejectsWith(noBranch.repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_auth', 404);

    const noCommit = setup();
    noCommit.gh.failNext('404', { on: 'GET /git/commits/' });
    await rejectsWith(noCommit.repo.commitChanges({ message: 'm', apply: appendPlan('!') }), 'github_auth', 404);

    const protectedBranch = setup();
    protectedBranch.gh.failNext('protected-branch');
    let runs = 0;
    await rejectsWith(protectedBranch.repo.commitChanges({ message: 'm', apply: async (ctx) => (runs++, appendPlan('!')(ctx)) }), 'github_auth', 422);
    assert.equal(runs, 1, 'branch protection is not retried');
    assert.equal(protectedBranch.gh.commits().length, 1);
  });

  test('deleting a file that does not exist is refused by GitHub, and nothing is committed', async () => {
    const { gh, repo } = setup();
    await rejectsWith(
      repo.commitChanges({ message: 'm', apply: async () => ({ files: [{ path: 'assets/images/teachers/none.jpg', delete: true }] }) }),
      'github_auth',
      422,
    );
    assert.equal(gh.commits().length, 1);
  });

  test('the plan and the arguments are checked', async () => {
    const { gh, repo } = setup();
    const plans = [
      undefined,
      {},
      { files: [] },
      { files: [null] },
      { files: [{ path: '../x', text: 'x' }] },
      { files: [{ path: '/abs', text: 'x' }] },
      { files: [{ path: 'a//b', text: 'x' }] },
      { files: [{ path: 'a\\b', text: 'x' }] },
      { files: [{ path: 'a', text: 'x' }, { path: 'a', delete: true }] },
      { files: [{ path: 'a', text: 'x', delete: true }] },
      { files: [{ path: 'a' }] },
      { files: [{ path: 'a', delete: false }] },
      { files: [{ path: 'a', text: 5 }] },
      { files: [{ path: 'a', text: 'lone \uD800' }] },
      { files: [{ path: 'a', base64: 'not base64!' }] },
      { files: [{ path: 'a', base64: 'QUJD\nREVG' }] },
    ];
    for (const plan of plans) {
      await assert.rejects(repo.commitChanges({ message: 'm', apply: async () => plan }), TypeError, JSON.stringify(plan));
    }
    assert.equal(gh.requests().filter((r) => r.method !== 'GET').length, 0, 'a bad plan writes nothing');
    await assert.rejects(repo.commitChanges({ apply: appendPlan('x') }), TypeError);
    await assert.rejects(repo.commitChanges({ message: '  ', apply: appendPlan('x') }), TypeError);
    await assert.rejects(repo.commitChanges({ message: 'm' }), TypeError);
    await assert.rejects(repo.commitChanges({ message: 'm', apply: appendPlan('x'), maxAttempts: 0 }), TypeError);
    await assert.rejects(repo.commitChanges(), TypeError);
  });

  test('GitHubError shape', () => {
    const err = new GitHubError('github_unavailable', 'x', { githubStatus: 503 });
    assert.ok(err instanceof Error);
    assert.equal(err.name, 'GitHubError');
    assert.equal(err.status, 502);
    assert.equal(err.githubStatus, 503);
    assert.equal(new GitHubError('conflict', 'x').status, 409);
    assert.equal(new GitHubError('github_auth', 'x').githubStatus, 0);
  });
});

// ---------------------------------------------------------------- the fake itself

describe('fake GitHub', () => {
  const api = (path) => `https://api.github.com/repos/${OWNER}/${REPO}${path}`;
  const headers = { authorization: `Bearer ${TOKEN}`, 'user-agent': 'test', 'x-github-api-version': '2022-11-28' };

  test('requires a bearer token, a User-Agent and a known API version', async () => {
    const { gh } = setup();
    assert.equal((await gh.fetch(api('/git/ref/heads/main'))).status, 401);
    assert.equal((await gh.fetch(api('/git/ref/heads/main'), { headers: { authorization: 'Bearer ' } })).status, 401);
    assert.equal((await gh.fetch(api('/git/ref/heads/main'), { headers: { authorization: `Bearer ${TOKEN}` } })).status, 403);
    assert.equal((await gh.fetch(api('/git/ref/heads/main'), { headers: { ...headers, 'x-github-api-version': '1999-01-01' } })).status, 400);
    assert.equal((await gh.fetch(api('/git/ref/heads/main'), { headers })).status, 200);
    assert.equal((await gh.fetch('https://api.github.com/repos/other/repo/git/ref/heads/main', { headers })).status, 404);
    await assert.rejects(gh.fetch('https://example.com/x', { headers }), TypeError);
    // Without `token`, any non-empty bearer token is accepted.
    const open = createFakeGitHub({ files: {} });
    assert.equal((await open.fetch(api('/git/ref/heads/main'), { headers: { authorization: 'Bearer anything', 'user-agent': 't' } })).status, 200);
  });

  test('blob ids are real git ids, trees refuse bad entries, refs move only forward', async () => {
    const { gh } = setup({ files: { 'a.txt': 'hello\n' } });
    const json = async (res) => ({ status: res.status, body: await res.json() });
    const head = gh.headSha();
    const commit = await json(await gh.fetch(api(`/git/commits/${head}`), { headers }));
    const blob = await json(await gh.fetch(api('/git/blobs'), { method: 'POST', headers, body: JSON.stringify({ content: 'aGVsbG8K', encoding: 'base64' }) }));
    assert.equal(blob.status, 201);
    assert.equal(blob.body.sha, 'ce013625030ba8dba906f756967f9e9ca394464a', 'git hash-object of "hello\\n"');
    const both = await gh.fetch(api('/git/trees'), { method: 'POST', headers, body: JSON.stringify({ base_tree: commit.body.tree.sha, tree: [{ path: 'b', mode: '100644', type: 'blob', sha: blob.body.sha, content: 'x' }] }) });
    assert.equal(both.status, 422);
    const missing = await gh.fetch(api('/git/trees'), { method: 'POST', headers, body: JSON.stringify({ base_tree: commit.body.tree.sha, tree: [{ path: 'nope', mode: '100644', type: 'blob', sha: null }] }) });
    assert.equal(missing.status, 422);
    const tree = await json(await gh.fetch(api('/git/trees'), { method: 'POST', headers, body: JSON.stringify({ base_tree: commit.body.tree.sha, tree: [{ path: 'b/c.txt', mode: '100644', type: 'blob', content: 'c' }] }) }));
    const orphan = await json(await gh.fetch(api('/git/commits'), { method: 'POST', headers, body: JSON.stringify({ message: 'orphan', tree: tree.body.sha, parents: [] }) }));
    const backwards = await json(await gh.fetch(api('/git/refs/heads/main'), { method: 'PATCH', headers, body: JSON.stringify({ sha: orphan.body.sha, force: false }) }));
    assert.equal(backwards.status, 422);
    assert.equal(backwards.body.message, 'Update is not a fast forward');
    assert.equal(gh.headSha(), head);
    const listing = await json(await gh.fetch(api('/contents/?ref=main'), { headers }));
    assert.deepEqual(listing.body.map((e) => [e.name, e.type]), [['a.txt', 'file']]);
  });

  test('compare: BASE...HEAD as git log BASE..HEAD, with branch names or shas; 404 for unknown refs', async () => {
    const { gh } = setup({ files: { 'a.txt': 'a\n' } });
    const get = async (path) => {
      const res = await gh.fetch(api(path), { headers });
      return { status: res.status, body: await res.json() };
    };
    const post = async (path, body) => (await gh.fetch(api(path), { method: 'POST', headers, body: JSON.stringify(body) })).json();
    const root = gh.headSha();
    const one = gh.commitDirect('b.txt', 'b\n', 'add b');
    const two = gh.commitDirect('a.txt', null, 'remove a');
    // A commit beside the branch, made through the API like an update that never landed.
    const tree = (await get(`/git/commits/${one}`)).body.tree.sha;
    const side = (await post('/git/commits', { message: 'side', tree, parents: [one] })).sha;
    for (const [basehead, status, aheadBy, behindBy] of [
      [`${two}...${two}`, 'identical', 0, 0],
      [`${root}...${two}`, 'ahead', 2, 0],
      [`${two}...${root}`, 'behind', 0, 2],
      [`main...${one}`, 'behind', 0, 1],
      [`main...${side}`, 'diverged', 1, 1],
      [`${side}...main`, 'diverged', 1, 1],
      ['main...main', 'identical', 0, 0],
    ]) {
      const { status: code, body } = await get(`/compare/${basehead}`);
      assert.equal(code, 200, basehead);
      assert.deepEqual([body.status, body.ahead_by, body.behind_by, body.total_commits, body.commits.length],
        [status, aheadBy, behindBy, aheadBy, aheadBy], basehead);
    }
    const forward = (await get(`/compare/${root}...main`)).body;
    assert.deepEqual(forward.commits.map((c) => [c.sha, c.commit.message]), [[one, 'add b'], [two, 'remove a']], 'oldest first');
    assert.equal(forward.base_commit.sha, root);
    assert.equal(forward.merge_base_commit.sha, root);
    assert.deepEqual(forward.files.map((f) => [f.filename, f.status]), [['a.txt', 'removed'], ['b.txt', 'added']]);
    assert.equal((await get(`/compare/main...${side}`)).body.merge_base_commit.sha, one);
    assert.equal((await get(`/compare/main...${'0'.repeat(40)}`)).status, 404);
    assert.equal((await get('/compare/main')).status, 404);
    const orphan = (await post('/git/commits', { message: 'orphan', tree, parents: [] })).sha;
    const unrelated = await get(`/compare/main...${orphan}`);
    assert.equal(unrelated.status, 404);
    assert.equal(unrelated.body.message, `No common ancestor between main and ${orphan}.`);
  });

  test('commitDirect, commits(), paths() and the failure queue', async () => {
    const { gh, repo } = setup({ files: { 'a.txt': 'a' } });
    const first = gh.headSha();
    const second = gh.commitDirect('b.txt', 'b', 'add b');
    const third = gh.commitDirect({ 'a.txt': null, 'c.bin': new Uint8Array([0, 255]) }, 'remove a, add c');
    assert.equal(gh.headSha(), third);
    assert.deepEqual(gh.paths(), ['b.txt', 'c.bin']);
    assert.deepEqual(gh.paths(first), ['a.txt']);
    assert.deepEqual(gh.commits().map((c) => [c.sha, c.message, c.added, c.deleted]), [
      [third, 'remove a, add c', ['c.bin'], ['a.txt']],
      [second, 'add b', ['b.txt'], []],
      [first, 'Initial commit', ['a.txt'], []],
    ]);
    assert.equal(gh.readText('a.txt', first), 'a');
    assert.deepEqual(gh.readBytes('c.bin'), new Uint8Array([0, 255]));
    assert.throws(() => gh.failNext('teapot'), TypeError);
    await assert.rejects(repo.readFile('c.bin'), FormatError, 'readFile is for UTF-8 text only');
    gh.commitDirect('d.txt', 'd');
    gh.failNext('404', { on: 'GET /contents/b.txt' });
    assert.equal((await repo.readFile('d.txt')).text, 'd', 'a narrowed failure waits for its request');
    assert.equal(await repo.readFile('b.txt'), null);
    assert.equal((await repo.readFile('b.txt')).text, 'b');
  });
});
