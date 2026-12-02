/**
 * In-memory GitHub for tests and the dev server (DESIGN.md §10). Node only.
 *
 *   const gh = createFakeGitHub({ owner, repo, branch, files: { 'content/teachers.js': text } });
 *   createRepoClient({ token: 'test-token', owner, repo, branch, fetchImpl: gh.fetch });
 *
 * gh.fetch serves exactly the endpoints src/github.js uses, on https://api.github.com, with
 * realistic status codes and bodies:
 *   GET   /repos/{o}/{r}/contents/{path}?ref=   (a file, or a folder listing; over 1 MB: 403 too_large)
 *   GET   /repos/{o}/{r}/git/ref/heads/{branch}
 *   GET   /repos/{o}/{r}/git/commits/{sha}
 *   GET   /repos/{o}/{r}/git/blobs/{sha}
 *   POST  /repos/{o}/{r}/git/blobs | git/trees | git/commits
 *   PATCH /repos/{o}/{r}/git/refs/heads/{branch}   (fast-forward only unless force)
 *   GET   /repos/{o}/{r}/compare/{base}...{head}   (branch names or commit shas, as `git log
 *         BASE..HEAD`: status identical, ahead (HEAD has commits BASE lacks), behind (BASE has
 *         commits HEAD lacks) or diverged, ahead_by, behind_by, total_commits, base_commit,
 *         merge_base_commit, commits (oldest first, at most 250) and files (merge base to HEAD,
 *         without patches); 404 for an unknown ref and "No common ancestor between …")
 * It requires a non-empty bearer token (or exactly `token`, when given) and a User-Agent.
 *
 * Objects are git-like: blob shas are real git blob ids (SHA-1 over "blob <size>\0" + bytes);
 * tree and commit ids are stable SHA-1 hashes of their contents (every commit gets a sequence
 * number, as a real commit gets a timestamp, so two commits never share an id).
 *
 * Test helpers:
 *   readText(path, ref?) / readBytes(path, ref?)   a file at the branch head (or ref), or null
 *   commits()            the branch history, newest first: { sha, message, parents, paths, added, modified, deleted, author, committer }
 *   failNext(kind, { on }?)  the next matching request fails: '5xx', '401', '403', '403-rate',
 *                        '403-secondary', '429', '404', '409', 'network'; or the next ref update
 *                        fails: 'non-fast-forward', 'protected-branch', '422-ref' (GitHub's
 *                        transient "Reference update failed"). The kinds 'applied-then-network'
 *                        and 'applied-then-5xx' carry the request out and then lose its answer,
 *                        as when a connection drops after GitHub did the work. `on` narrows the
 *                        match to requests whose "METHOD /path-after-repo" starts with it, e.g.
 *                        'POST /git/trees'.
 *   commitDirect(path, content | null, message?)  another writer commits (null deletes); also
 *                        commitDirect({ path: content, … }, message?). Moves the head; returns the sha.
 *   headSha(), paths(ref?), requests(), clearRequests()
 */

import { createHash } from 'node:crypto';

const API_ORIGIN = 'https://api.github.com';
const DOCS = 'https://docs.github.com/rest';
const SUPPORTED_API_VERSIONS = new Set(['2022-11-28', '2026-03-10']);
const CONTENTS_LIMIT = 1024 * 1024; // the contents API serves files up to 1 MB with the default media type
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const FAIL_KINDS = new Set([
  '5xx', '401', '403', '403-rate', '403-secondary', '429', '404', '409', 'network', 'non-fast-forward', 'protected-branch',
  '422-ref', 'applied-then-network', 'applied-then-5xx',
]);
const REF_UPDATE_KINDS = new Set(['non-fast-forward', 'protected-branch', '422-ref']);

const encoder = new TextEncoder();

function sha1(...parts) {
  const hash = createHash('sha1');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

function toBytes(content) {
  if (typeof content === 'string') return encoder.encode(content);
  if (content instanceof Uint8Array) return new Uint8Array(content);
  throw new TypeError('file content must be a string or a Uint8Array');
}

/** GitHub wraps base64 content at 60 characters per line, ending with a newline. */
function wrappedBase64(bytes) {
  const b64 = Buffer.from(bytes).toString('base64');
  return b64 ? b64.match(/.{1,60}/g).join('\n') + '\n' : '';
}

function isValidPath(path) {
  return typeof path === 'string' && path.length > 0 && path.split('/').every((p) => p !== '' && p !== '.' && p !== '..');
}

export function createFakeGitHub({ owner = 'TamApisak', repo = 'buddhist-dhamma', branch = 'main', files = {}, token } = {}) {
  const blobs = new Map(); // sha -> Uint8Array
  const trees = new Map(); // sha -> Map(path -> blob sha), a flat view of the whole tree
  const commitObjects = new Map(); // sha -> { tree, parents, message, author, committer }
  const log = [];
  const failures = [];
  let head = null;
  let seq = 0;
  let rateRemaining = 5000;
  const repoPrefix = `/repos/${owner}/${repo}`;
  const repoUrl = API_ORIGIN + repoPrefix;

  function putBlob(bytes) {
    const sha = sha1(`blob ${bytes.length}\0`, bytes);
    if (!blobs.has(sha)) blobs.set(sha, bytes);
    return sha;
  }

  function putTree(map) {
    const entries = [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sha = sha1('tree\n', entries.map(([p, s]) => `100644 ${p}\0${s}\n`).join(''));
    if (!trees.has(sha)) trees.set(sha, new Map(entries));
    return sha;
  }

  function putCommit({ tree, parents, message, author = null, committer = null }) {
    seq += 1;
    const sha = sha1(`commit\ntree ${tree}\n`, parents.map((p) => `parent ${p}\n`).join(''), `seq ${seq}\n\n${message}`);
    commitObjects.set(sha, { tree, parents: [...parents], message, author, committer, seq });
    return sha;
  }

  // Seed: one initial commit holding `files`.
  {
    const map = new Map();
    for (const [path, content] of Object.entries(files)) {
      if (!isValidPath(path)) throw new TypeError(`invalid seed path: ${path}`);
      map.set(path, putBlob(toBytes(content)));
    }
    head = putCommit({ tree: putTree(map), parents: [], message: 'Initial commit' });
  }

  const treeOf = (commitSha) => trees.get(commitObjects.get(commitSha).tree);

  function resolveRef(ref) {
    if (ref === undefined || ref === branch || ref === `heads/${branch}` || ref === `refs/heads/${branch}`) return head;
    return commitObjects.has(ref) ? ref : null;
  }

  function isAncestor(ancestor, of) {
    const seen = new Set();
    const queue = [of];
    while (queue.length) {
      const sha = queue.shift();
      if (sha === ancestor) return true;
      if (seen.has(sha)) continue;
      seen.add(sha);
      queue.push(...(commitObjects.get(sha)?.parents ?? []));
    }
    return false;
  }

  /** Every commit reachable from `sha`, itself included. */
  function ancestorsOf(sha) {
    const seen = new Set();
    const queue = [sha];
    while (queue.length) {
      const next = queue.shift();
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(commitObjects.get(next)?.parents ?? []));
    }
    return seen;
  }

  /** The commit nearest to `head` (breadth first) that `base` reaches too, or null. */
  function mergeBase(base, head) {
    const fromBase = ancestorsOf(base);
    const seen = new Set();
    const queue = [head];
    while (queue.length) {
      const sha = queue.shift();
      if (seen.has(sha)) continue;
      seen.add(sha);
      if (fromBase.has(sha)) return sha;
      queue.push(...(commitObjects.get(sha)?.parents ?? []));
    }
    return null;
  }

  // ---------------------------------------------------------------- responses

  function rateHeaders() {
    // Counts down but never reaches 0 on its own: only failNext('403-rate') looks rate limited.
    rateRemaining = rateRemaining > 1 ? rateRemaining - 1 : 5000;
    return {
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(rateRemaining),
      'x-ratelimit-used': String(5000 - rateRemaining),
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
      'x-ratelimit-resource': 'core',
      'x-github-api-version-selected': '2022-11-28',
      'x-github-request-id': `FAKE:${seq}:${log.length}`,
    };
  }

  function json(status, body, extraHeaders = {}) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', ...rateHeaders(), ...extraHeaders },
    });
  }

  function error(status, message, extra = {}, extraHeaders = {}) {
    return json(status, { message, ...extra, documentation_url: DOCS, status: String(status) }, extraHeaders);
  }

  function failureResponse(kind) {
    const reset = String(Math.floor(Date.now() / 1000) + 3600);
    switch (kind) {
      case 'network':
        throw new TypeError('fetch failed');
      case '5xx':
        return new Response('<!DOCTYPE html><html><body><h1>Unicorn!</h1><p>502 Bad Gateway</p></body></html>', {
          status: 502,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      case '401':
        return error(401, 'Bad credentials');
      case '403':
        return error(403, 'Resource not accessible by personal access token');
      case '403-rate':
        return error(403, 'API rate limit exceeded for user ID 1.', {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset });
      case '403-secondary':
        return error(403, 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.', {}, { 'retry-after': '60' });
      case '429':
        return error(429, 'API rate limit exceeded for user ID 1.', {}, { 'retry-after': '60' });
      case '404':
        return error(404, 'Not Found');
      case '409':
        return error(409, 'Conflict');
      case 'non-fast-forward':
        return error(422, 'Update is not a fast forward');
      case 'protected-branch':
        return error(422, `Protected branch update failed for refs/heads/${branch}.`);
      case '422-ref':
        return error(422, 'Reference update failed');
      default:
        throw new Error(`unknown failure kind ${kind}`);
    }
  }

  /** After the request was carried out: its answer is lost. */
  function lostAnswer(kind) {
    if (kind === 'applied-then-network') throw new TypeError('fetch failed');
    return new Response('<!DOCTYPE html><html><body><h1>Unicorn!</h1><p>504 Gateway Timeout</p></body></html>', {
      status: 504,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }

  function takeFailure(method, relPath) {
    const target = `${method} ${relPath}`;
    const i = failures.findIndex(({ on }) => (typeof on === 'function' ? on(method, relPath) : target.startsWith(on)));
    return i === -1 ? null : failures.splice(i, 1)[0];
  }

  // ---------------------------------------------------------------- endpoints

  function fileObject(path, sha, bytes) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return {
      type: 'file',
      encoding: 'base64',
      size: bytes.length,
      name,
      path,
      content: wrappedBase64(bytes),
      sha,
      url: `${repoUrl}/contents/${path}?ref=${branch}`,
      git_url: `${repoUrl}/git/blobs/${sha}`,
      html_url: `https://github.com/${owner}/${repo}/blob/${branch}/${path}`,
      download_url: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`,
    };
  }

  function getContents(relPath, query) {
    const ref = query.get('ref') ?? undefined;
    const commitSha = resolveRef(ref);
    if (!commitSha) return error(404, `No commit found for the ref ${ref}`);
    const tree = treeOf(commitSha);
    let path;
    try {
      path = relPath.split('/').filter(Boolean).map(decodeURIComponent).join('/');
    } catch {
      return error(404, 'Not Found');
    }
    if (tree.has(path)) {
      const sha = tree.get(path);
      const bytes = blobs.get(sha);
      if (bytes.length > CONTENTS_LIMIT) {
        return error(
          403,
          'This API returns blobs up to 1 MB in size. The requested blob is too large to fetch via the API, but you can use the Git Data API to request blobs up to 100 MB in size.',
          { errors: [{ resource: 'Blob', field: 'data', code: 'too_large' }] },
        );
      }
      return json(200, fileObject(path, sha, bytes));
    }
    const prefix = path ? path + '/' : '';
    const children = new Map();
    for (const [p, sha] of tree) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const slash = rest.indexOf('/');
      const name = slash === -1 ? rest : rest.slice(0, slash);
      if (children.has(name)) continue;
      children.set(
        name,
        slash === -1
          ? { type: 'file', name, path: prefix + name, sha, size: blobs.get(sha).length }
          : { type: 'dir', name, path: prefix + name, sha: sha1('dir\n', prefix + name), size: 0 },
      );
    }
    if (!children.size) return error(404, 'Not Found');
    return json(200, [...children.values()].sort((a, b) => (a.name < b.name ? -1 : 1)));
  }

  function refObject() {
    return {
      ref: `refs/heads/${branch}`,
      node_id: 'REF_fake',
      url: `${repoUrl}/git/refs/heads/${branch}`,
      object: { sha: head, type: 'commit', url: `${repoUrl}/git/commits/${head}` },
    };
  }

  const PERSON = Object.freeze({ name: 'Fake Token Owner', email: 'token-owner@example.com', date: '2026-11-30T00:00:00Z' });
  const UNSIGNED = Object.freeze({ verified: false, reason: 'unsigned', signature: null, payload: null });

  /** A commit as the Git Data API shows it (GET /git/commits/{sha}). */
  function commitObject(sha) {
    const c = commitObjects.get(sha);
    return {
      sha,
      node_id: `C_${sha.slice(0, 12)}`,
      url: `${repoUrl}/git/commits/${sha}`,
      html_url: `https://github.com/${owner}/${repo}/commit/${sha}`,
      author: c.author ?? PERSON,
      committer: c.committer ?? PERSON,
      tree: { sha: c.tree, url: `${repoUrl}/git/trees/${c.tree}` },
      message: c.message,
      parents: c.parents.map((p) => ({ sha: p, url: `${repoUrl}/git/commits/${p}`, html_url: `https://github.com/${owner}/${repo}/commit/${p}` })),
      verification: UNSIGNED,
    };
  }

  /** A commit as the commits and compare APIs show it. */
  function restCommit(sha) {
    const c = commitObjects.get(sha);
    return {
      sha,
      node_id: `C_${sha.slice(0, 12)}`,
      commit: {
        author: c.author ?? PERSON,
        committer: c.committer ?? PERSON,
        message: c.message,
        tree: { sha: c.tree, url: `${repoUrl}/git/trees/${c.tree}` },
        url: `${repoUrl}/git/commits/${sha}`,
        comment_count: 0,
        verification: UNSIGNED,
      },
      url: `${repoUrl}/commits/${sha}`,
      html_url: `https://github.com/${owner}/${repo}/commit/${sha}`,
      comments_url: `${repoUrl}/commits/${sha}/comments`,
      author: null,
      committer: null,
      parents: c.parents.map((p) => ({ sha: p, url: `${repoUrl}/commits/${p}`, html_url: `https://github.com/${owner}/${repo}/commit/${p}` })),
    };
  }

  /** The files that differ between two commits' trees, by name, without patches. */
  function changedFiles(from, to) {
    const before = treeOf(from);
    const after = treeOf(to);
    const entry = (filename, sha, status) => ({
      sha,
      filename,
      status,
      blob_url: `https://github.com/${owner}/${repo}/blob/${to}/${filename}`,
      raw_url: `https://github.com/${owner}/${repo}/raw/${to}/${filename}`,
      contents_url: `${repoUrl}/contents/${filename}?ref=${to}`,
    });
    const files = [];
    for (const [filename, sha] of after) {
      if (!before.has(filename)) files.push(entry(filename, sha, 'added'));
      else if (before.get(filename) !== sha) files.push(entry(filename, sha, 'modified'));
    }
    for (const [filename, sha] of before) if (!after.has(filename)) files.push(entry(filename, sha, 'removed'));
    return files.sort((a, b) => (a.filename < b.filename ? -1 : 1));
  }

  /**
   * GET /compare/{base}...{head}, as `git log BASE..HEAD`: ahead_by counts the commits HEAD has
   * that BASE lacks, behind_by the reverse; status is identical, ahead, behind or diverged.
   */
  function compare(basehead) {
    let text;
    try {
      text = decodeURIComponent(basehead);
    } catch {
      return error(404, 'Not Found');
    }
    const parts = text.split('...');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return error(404, 'Not Found');
    const [baseRef, headRef] = parts;
    const base = resolveRef(baseRef);
    const tip = resolveRef(headRef);
    if (!base || !tip) return error(404, 'Not Found');
    const common = mergeBase(base, tip);
    if (!common) return error(404, `No common ancestor between ${baseRef} and ${headRef}.`);
    const fromBase = ancestorsOf(base);
    const fromTip = ancestorsOf(tip);
    const ahead = [...fromTip].filter((sha) => !fromBase.has(sha)).sort((a, b) => commitObjects.get(a).seq - commitObjects.get(b).seq);
    const behindBy = [...fromBase].filter((sha) => !fromTip.has(sha)).length;
    const status = ahead.length && behindBy ? 'diverged' : ahead.length ? 'ahead' : behindBy ? 'behind' : 'identical';
    const page = `https://github.com/${owner}/${repo}/compare/${text}`;
    return json(200, {
      url: `${repoUrl}/compare/${text}`,
      html_url: page,
      permalink_url: `https://github.com/${owner}/${repo}/compare/${owner}:${base}...${owner}:${tip}`,
      diff_url: `${page}.diff`,
      patch_url: `${page}.patch`,
      base_commit: restCommit(base),
      merge_base_commit: restCommit(common),
      status,
      ahead_by: ahead.length,
      behind_by: behindBy,
      total_commits: ahead.length,
      commits: ahead.slice(0, 250).map(restCommit),
      files: changedFiles(common, tip),
    });
  }

  function createBlob(body) {
    if (!body || typeof body.content !== 'string') return error(422, 'Invalid request.\n\n"content" wasn\'t supplied.');
    const encoding = body.encoding ?? 'utf-8';
    let bytes;
    if (encoding === 'base64') {
      const b64 = body.content.replace(/\s+/g, '');
      if (!BASE64.test(b64)) return error(422, 'Invalid request.\n\n"content" is not valid Base64.');
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    } else if (encoding === 'utf-8' || encoding === 'utf8') {
      bytes = encoder.encode(body.content);
    } else {
      return error(422, `Invalid request.\n\n"encoding" must be utf-8 or base64, not ${encoding}.`);
    }
    const sha = putBlob(bytes);
    return json(201, { url: `${repoUrl}/git/blobs/${sha}`, sha });
  }

  function createTree(body) {
    if (!body || !Array.isArray(body.tree)) return error(422, 'Invalid request.\n\n"tree" wasn\'t supplied.');
    let map = new Map();
    if (body.base_tree !== undefined && body.base_tree !== null) {
      if (!trees.has(body.base_tree)) return error(422, 'Invalid tree info: base_tree does not exist');
      map = new Map(trees.get(body.base_tree));
    }
    for (const entry of body.tree) {
      const { path, mode, type } = entry ?? {};
      if (!isValidPath(path)) return error(422, `tree.path contains a malformed path component: ${String(path)}`);
      if (mode !== '100644' && mode !== '100755') return error(422, `tree.mode ${String(mode)} is not supported by this fake`);
      if (type !== 'blob') return error(422, `tree.type ${String(type)} is not supported by this fake`);
      const hasSha = Object.hasOwn(entry, 'sha');
      const hasContent = Object.hasOwn(entry, 'content');
      if (hasSha === hasContent) return error(422, 'Must supply either tree.sha or tree.content. Request will be rejected if both are present.');
      if (hasSha && entry.sha === null) {
        if (!map.has(path)) return error(422, `GitRPC::BadObjectState: cannot delete ${path}, which does not exist`);
        map.delete(path);
        continue;
      }
      let blobSha;
      if (hasSha) {
        if (typeof entry.sha !== 'string' || !blobs.has(entry.sha)) return error(422, `tree.sha ${String(entry.sha)} is not a valid blob`);
        blobSha = entry.sha;
      } else {
        if (typeof entry.content !== 'string') return error(422, 'tree.content must be a string');
        blobSha = putBlob(encoder.encode(entry.content));
      }
      // A file cannot replace a folder, nor live inside a file.
      for (const p of map.keys()) {
        if (p.startsWith(path + '/') || path.startsWith(p + '/')) return error(422, `tree.path ${path} conflicts with ${p}`);
      }
      map.set(path, blobSha);
    }
    const sha = putTree(map);
    const tree = [...trees.get(sha)].map(([path, s]) => ({ path, mode: '100644', type: 'blob', sha: s, size: blobs.get(s).length, url: `${repoUrl}/git/blobs/${s}` }));
    return json(201, { sha, url: `${repoUrl}/git/trees/${sha}`, tree, truncated: false });
  }

  function createCommit(body) {
    if (!body || typeof body.message !== 'string' || body.message === '') return error(422, 'Invalid request.\n\n"message" wasn\'t supplied.');
    if (typeof body.tree !== 'string' || !trees.has(body.tree)) return error(422, 'Tree SHA does not exist');
    const parents = body.parents ?? [];
    if (!Array.isArray(parents) || parents.some((p) => typeof p !== 'string' || !commitObjects.has(p))) {
      return error(422, 'Parent SHA does not exist or is not a commit object');
    }
    const sha = putCommit({ tree: body.tree, parents, message: body.message, author: body.author ?? null, committer: body.committer ?? null });
    return json(201, commitObject(sha));
  }

  function updateRef(body) {
    if (!body || typeof body.sha !== 'string') return error(422, 'Invalid request.\n\n"sha" wasn\'t supplied.');
    if (!commitObjects.has(body.sha)) return error(422, 'Object does not exist');
    if (body.force !== true && !isAncestor(head, body.sha)) return error(422, 'Update is not a fast forward');
    head = body.sha;
    return json(200, refObject());
  }

  function route(method, relPath, query, body) {
    let m;
    if (method === 'GET' && (m = /^\/contents(?:\/(.*))?$/.exec(relPath))) return getContents(m[1] ?? '', query);
    if (method === 'GET' && relPath === `/git/ref/heads/${branch}`) return json(200, refObject());
    if (method === 'GET' && relPath.startsWith('/git/ref/')) return error(404, 'Not Found');
    if (method === 'GET' && (m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(relPath))) {
      return commitObjects.has(m[1]) ? json(200, commitObject(m[1])) : error(404, 'Not Found');
    }
    if (method === 'GET' && (m = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(relPath))) {
      const bytes = blobs.get(m[1]);
      return bytes
        ? json(200, { sha: m[1], node_id: `B_${m[1].slice(0, 12)}`, size: bytes.length, url: `${repoUrl}/git/blobs/${m[1]}`, content: wrappedBase64(bytes), encoding: 'base64' })
        : error(404, 'Not Found');
    }
    if (method === 'GET' && (m = /^\/compare\/(.+)$/.exec(relPath))) return compare(m[1]);
    if (method === 'POST' && relPath === '/git/blobs') return createBlob(body);
    if (method === 'POST' && relPath === '/git/trees') return createTree(body);
    if (method === 'POST' && relPath === '/git/commits') return createCommit(body);
    if (method === 'PATCH' && relPath === `/git/refs/heads/${branch}`) return updateRef(body);
    if (method === 'PATCH' && relPath.startsWith('/git/refs/')) return error(422, 'Reference does not exist');
    return error(404, 'Not Found');
  }

  async function fakeFetch(input, init) {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const rawBody = method === 'GET' || method === 'HEAD' ? '' : await request.text();
    let body;
    let badJson = false;
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        badJson = true;
      }
    }
    const inRepo = url.pathname === repoPrefix || url.pathname.startsWith(repoPrefix + '/');
    const relPath = inRepo ? url.pathname.slice(repoPrefix.length) : url.pathname;
    log.push({
      method,
      url: request.url,
      path: url.pathname,
      relPath,
      query: url.search,
      headers: Object.fromEntries(request.headers),
      body,
      cache: request.cache,
    });

    if (url.origin !== API_ORIGIN) throw new TypeError(`fake GitHub serves only ${API_ORIGIN}, not ${url.origin}`);
    const failure = takeFailure(method, relPath);
    if (failure && failure.kind.startsWith('applied-then-')) {
      await answer(request, method, relPath, url, body, badJson, inRepo);
      return lostAnswer(failure.kind);
    }
    if (failure) return failureResponse(failure.kind);
    return answer(request, method, relPath, url, body, badJson, inRepo);
  }

  /** The normal answer to a request. */
  async function answer(request, method, relPath, url, body, badJson, inRepo) {
    const auth = request.headers.get('authorization') ?? '';
    const bearer = /^Bearer (\S+)$/.exec(auth);
    if (!bearer) return error(401, 'Requires authentication');
    if (token !== undefined && bearer[1] !== token) return error(401, 'Bad credentials');
    if (!request.headers.get('user-agent')) {
      return error(403, 'Request forbidden by administrative rules. Please make sure your request has a User-Agent header.');
    }
    const version = request.headers.get('x-github-api-version');
    if (version !== null && !SUPPORTED_API_VERSIONS.has(version)) return error(400, `Unsupported API version: ${version}`);
    if (badJson) return error(400, 'Problems parsing JSON');
    if (!inRepo) return error(404, 'Not Found');
    return route(method, relPath, url.searchParams, body);
  }

  // ---------------------------------------------------------------- helpers for tests

  function readBytes(path, ref) {
    const commitSha = resolveRef(ref);
    if (!commitSha) return null;
    const sha = treeOf(commitSha).get(path);
    return sha ? new Uint8Array(blobs.get(sha)) : null;
  }

  function readText(path, ref) {
    const bytes = readBytes(path, ref);
    return bytes ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : null;
  }

  function commits() {
    const out = [];
    for (let sha = head; sha; ) {
      const c = commitObjects.get(sha);
      const tree = trees.get(c.tree);
      const parentTree = c.parents[0] ? treeOf(c.parents[0]) : new Map();
      const added = [];
      const modified = [];
      const deleted = [];
      for (const [p, s] of tree) {
        if (!parentTree.has(p)) added.push(p);
        else if (parentTree.get(p) !== s) modified.push(p);
      }
      for (const p of parentTree.keys()) if (!tree.has(p)) deleted.push(p);
      out.push({
        sha,
        message: c.message,
        parents: [...c.parents],
        paths: [...added, ...modified, ...deleted].sort(),
        added: added.sort(),
        modified: modified.sort(),
        deleted: deleted.sort(),
        author: c.author,
        committer: c.committer,
      });
      sha = c.parents[0];
    }
    return out;
  }

  function failNext(kind, { on } = {}) {
    if (!FAIL_KINDS.has(kind)) throw new TypeError(`failNext: unknown kind ${kind}`);
    failures.push({ kind, on: on ?? (REF_UPDATE_KINDS.has(kind) ? 'PATCH /git/refs/' : '') });
  }

  function commitDirect(pathOrChanges, content, message) {
    const changes = typeof pathOrChanges === 'string' ? { [pathOrChanges]: content } : pathOrChanges;
    const msg = (typeof pathOrChanges === 'string' ? message : content) ?? 'Direct commit';
    const map = new Map(treeOf(head));
    for (const [path, value] of Object.entries(changes)) {
      if (!isValidPath(path)) throw new TypeError(`invalid path: ${path}`);
      if (value === null) map.delete(path);
      else map.set(path, putBlob(toBytes(value)));
    }
    head = putCommit({ tree: putTree(map), parents: [head], message: msg });
    return head;
  }

  return {
    fetch: fakeFetch,
    readText,
    readBytes,
    commits,
    failNext,
    commitDirect,
    headSha: () => head,
    paths: (ref) => {
      const commitSha = resolveRef(ref);
      return commitSha ? [...treeOf(commitSha).keys()].sort() : [];
    },
    requests: () => log.map((entry) => ({ ...entry, headers: { ...entry.headers } })),
    clearRequests: () => void (log.length = 0),
  };
}
