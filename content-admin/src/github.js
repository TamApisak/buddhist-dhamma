/**
 * GitHub client: reads content files and writes ONE commit per editor action through the Git
 * Data API (DESIGN.md §10). Works in the Worker and in Node (tests pass a fake fetch).
 *
 * commitChanges runs, per attempt:
 *   1. GET   /repos/{o}/{r}/git/ref/heads/{branch}         -> headSha
 *   2. GET   /repos/{o}/{r}/git/commits/{headSha}           -> baseTreeSha
 *   3. plan = await apply({ readAt, existsAt, shaAt })   (they read at headSha, so one attempt sees one snapshot)
 *   4. POST  /repos/{o}/{r}/git/blobs    for each base64 (binary) file
 *   5. POST  /repos/{o}/{r}/git/trees    { base_tree, tree }
 *   6. POST  /repos/{o}/{r}/git/commits  { message, tree, parents: [headSha] }   (no author/committer)
 *   7. PATCH /repos/{o}/{r}/git/refs/heads/{branch}  { sha, force: false }
 * A 422 "not a fast forward" in step 7 means someone else committed meanwhile: after a short
 * random pause the next attempt starts again from step 1 and re-runs apply on the fresh content.
 *
 * A ref update can also be applied by GitHub while its answer is lost (a dropped connection, or
 * a 5xx after the update). So after any unclear answer to step 7 the next attempt first looks at
 * the branch: when that commit is in the branch's history (the head, the head's parent, or, asked
 * of GitHub's compare API, any older ancestor: other saves may land on top during the pause), the
 * change has landed and the call succeeds with that commit, without writing it twice. After the
 * last attempt the branch is checked once more the same way.
 *
 * The token never appears in an error message, and error messages carry no file contents.
 */

import { FormatError } from './codec.js';

const API_ORIGIN = 'https://api.github.com';
const API_VERSION = '2022-11-28';

/** HTTP status the content admin API answers with, per error code (DESIGN.md §6). */
const STATUS_FOR_CODE = Object.freeze({ github_auth: 502, github_unavailable: 502, conflict: 409, busy: 503 });

/**
 * A GitHub request failed. `code` is the API error code: github_auth (the token, its scope or the
 * branch settings are wrong: tell the administrator), github_unavailable (GitHub is down or rate
 * limited: try again later) or busy (other saves kept moving the branch: save again). `status` is
 * the status the content admin API answers with (502 or 503); `githubStatus` is GitHub's own
 * (0 for a network error).
 */
export class GitHubError extends Error {
  constructor(code, message, { githubStatus = 0, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'GitHubError';
    this.code = code;
    this.status = STATUS_FOR_CODE[code] ?? 502;
    this.githubStatus = githubStatus;
  }
}

const CONFLICT_CODES = new Set(['exists', 'gone', 'conflict']);

/**
 * Thrown by an apply() function when the entry changed under the editor: `exists` (create, but the
 * id is taken), `gone` (update or delete, but the id is missing) or `conflict` (the stored entry's
 * hash differs from baseHash). The API answers 409 with this code. commitChanges never retries it.
 */
export class ConflictError extends Error {
  constructor(code, message) {
    if (!CONFLICT_CODES.has(code)) throw new TypeError(`ConflictError code must be exists, gone or conflict, not ${String(code)}`);
    super(message || `conflict: ${code}`);
    this.name = 'ConflictError';
    this.code = code;
    this.status = 409;
  }
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^(?![/.])(?!.*(?:\.\.|\/\/|\/\.|@\{|\.lock$|[/.]$))[A-Za-z0-9._/-]{1,200}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Base64 is checked with a negated character class, which runs in linear time and never
// recurses. (A grouped pattern such as (?:[A-Za-z0-9+/]{4})* overflows V8's regexp stack from
// about 3.36 MB of decoded data, and costs several milliseconds of CPU on a 500 KB photo.)
const NOT_BASE64 = /[^A-Za-z0-9+/=]/;
const isBase64 = (s) => s.length % 4 === 0 && !NOT_BASE64.test(s);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** A repository-relative file path such as "content/teachers.js". Refuses "..", "//", "\" and controls. */
function assertRepoPath(path) {
  const ok =
    typeof path === 'string' &&
    path.length > 0 &&
    path.length <= 400 &&
    !/[\u0000-\u001F\u007F\\]/.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
  if (!ok) throw new TypeError(`invalid repository path: ${JSON.stringify(String(path)).slice(0, 80)}`);
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

/** GitHub sends base64 wrapped at 60 columns; anything that is not base64 is refused. */
function base64ToBytes(b64) {
  const clean = b64.replace(/[\r\n]/g, '');
  if (!isBase64(clean)) throw new Error('not base64');
  const binary = atob(clean); // throws on "=" anywhere but at the end
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeUtf8(bytes, path) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new FormatError(`${path} is not valid UTF-8`);
  }
}

async function readJson(res) {
  let text;
  try {
    text = await res.text();
  } catch {
    return null;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null; // for example an HTML error page from a proxy
  }
}

async function discard(res) {
  try {
    await res.body?.cancel();
  } catch {
    // nothing to free
  }
}

function githubMessage(data) {
  return data && typeof data.message === 'string' ? data.message.replace(/\s+/g, ' ').slice(0, 200) : '';
}

/** Primary limit: x-ratelimit-remaining 0. Secondary limit: retry-after, or a message saying so. */
function isRateLimited(res) {
  return (
    res.headers.get('x-ratelimit-remaining') === '0' ||
    res.headers.has('retry-after') ||
    /rate limit/i.test(githubMessage(res.data))
  );
}

/** The contents API refuses files over 1 MB with 403 and errors[].code "too_large". */
function isTooLarge(data) {
  return (
    (Array.isArray(data?.errors) && data.errors.some((e) => e && e.code === 'too_large')) ||
    /too large/i.test(githubMessage(data))
  );
}

const isNotFastForward = (data) => /fast[ -]?forward/i.test(githubMessage(data));

/** Refusals a repository setting causes (branch protection, rulesets): retrying cannot help. */
const isRuleRefusal = (data) => /protected branch|\brule|ruleset/i.test(githubMessage(data));

/**
 * GitHub's answers that go away by themselves: 409 Conflict, and a 422 that reports a failed or
 * locked ref update or "the endpoint has been spammed" (docs: Git database, refs/trees/commits).
 */
const isTransientRefusal = (status, data) =>
  status === 409 || (status === 422 && !isRuleRefusal(data) && /reference update failed|cannot lock|could not lock|spammed|try again/i.test(githubMessage(data)));

/** Checks apply()'s plan and returns its files as { kind, path, … }. */
function checkPlan(plan) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.files) || plan.files.length === 0) {
    throw new TypeError('apply() must return { files: [ … ], result } with at least one file');
  }
  const seen = new Set();
  return plan.files.map((file, i) => {
    if (!file || typeof file !== 'object') throw new TypeError(`plan.files[${i}] must be an object`);
    assertRepoPath(file.path);
    if (seen.has(file.path)) throw new TypeError(`plan.files lists ${file.path} twice`);
    seen.add(file.path);
    const kinds = ['text', 'base64', 'delete'].filter((k) => file[k] !== undefined);
    if (kinds.length !== 1) throw new TypeError(`plan.files[${i}] needs exactly one of text, base64 or delete`);
    const [kind] = kinds;
    if (kind === 'delete' && file.delete !== true) throw new TypeError(`plan.files[${i}].delete must be true`);
    if (kind === 'text' && (typeof file.text !== 'string' || LONE_SURROGATE.test(file.text))) {
      throw new TypeError(`plan.files[${i}].text must be a well-formed string`);
    }
    if (kind === 'base64' && (typeof file.base64 !== 'string' || file.base64 === '' || !isBase64(file.base64))) {
      throw new TypeError(`plan.files[${i}].base64 must be base64 without line breaks`);
    }
    return { kind, path: file.path, text: file.text, base64: file.base64 };
  });
}

/**
 * createRepoClient({ token, owner, repo, branch, fetchImpl = fetch, userAgent, retryDelayMs = 500,
 *                    attemptDelayMs })
 * -> { readFile(path), commitChanges({ message, apply, maxAttempts = 4 }) }
 *
 * Missing or invalid settings do not throw here (so the app can still answer 503 not_configured);
 * every call then fails with GitHubError github_auth, before anything is sent.
 * retryDelayMs is the pause before the single retry after a network error or 5xx (tests shorten it).
 * attemptDelayMs ([min, max], default [retryDelayMs / 5, retryDelayMs * 1.6], so 100–800 ms) is
 * the random pause before a commit attempt after the first, so saves that collided do not
 * collide again in step.
 */
export function createRepoClient({
  token,
  owner,
  repo,
  branch,
  fetchImpl = fetch,
  userAgent = 'kammathan-content-admin',
  retryDelayMs = 500,
  attemptDelayMs = [retryDelayMs / 5, retryDelayMs * 1.6],
} = {}) {
  const bearer = typeof token === 'string' ? token.trim() : '';
  const repoPath = `/repos/${owner}/${repo}`;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const [pauseMin, pauseMax] = attemptDelayMs;
  const attemptPause = () => sleep(pauseMin + Math.random() * Math.max(0, pauseMax - pauseMin));

  function ensureSettings() {
    if (!bearer || /[^\x21-\x7E]/.test(bearer)) throw new GitHubError('github_auth', 'REPO_TOKEN is missing or malformed');
    if (!OWNER.test(String(owner)) || !REPO.test(String(repo)) || !BRANCH.test(String(branch))) {
      throw new GitHubError('github_auth', 'GITHUB_OWNER, GITHUB_REPO or GITHUB_BRANCH is not valid');
    }
  }

  /** One request, retried once after retryDelayMs on a network error or 5xx. */
  async function send(method, path, { query, body } = {}) {
    ensureSettings();
    const url = API_ORIGIN + path + (query ? '?' + new URLSearchParams(query).toString() : '');
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${bearer}`,
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': userAgent,
    };
    const init = { method, headers, cache: 'no-store' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    for (let attempt = 1; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, init);
      } catch (err) {
        if (attempt === 1) {
          await sleep(retryDelayMs);
          continue;
        }
        throw new GitHubError('github_unavailable', `${method} ${path}: network error`, { cause: err });
      }
      if (res.status >= 500 && attempt === 1) {
        await discard(res);
        await sleep(retryDelayMs);
        continue;
      }
      return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: res.headers, data: await readJson(res) };
    }
  }

  /** The GitHubError for a failed response. */
  function failure(method, path, res) {
    const message = githubMessage(res.data);
    const label = `${method} ${path}: GitHub answered ${res.status}${message ? ` (${message})` : ''}`;
    const s = res.status;
    const unavailable = s >= 500 || s === 429 || (s === 403 && isRateLimited(res)) || isTransientRefusal(s, res.data);
    // Everything else (401, 403, 404 on the ref, commit or a write, a 422 from branch protection
    // or a ruleset, other refusals) is a setup problem for the administrator.
    return new GitHubError(unavailable ? 'github_unavailable' : 'github_auth', label, { githubStatus: s });
  }

  async function getJson(method, path, options) {
    const res = await send(method, path, options);
    if (!res.ok) throw failure(method, path, res);
    if (!res.data || typeof res.data !== 'object') {
      throw new GitHubError('github_unavailable', `${method} ${path}: unexpected response`, { githubStatus: res.status });
    }
    return res.data;
  }

  function expectSha(value, what) {
    if (typeof value !== 'string' || !SHA.test(value)) throw new GitHubError('github_unavailable', `unexpected ${what} in GitHub's response`);
    return value;
  }

  /**
   * The blob sha of a file from its parent folder's listing (at most 1,000 entries), or null when
   * there is no such file. Nothing is downloaded: used for files over 1 MB, and to check that a
   * file exists before a commit deletes it.
   */
  async function shaFromListing(path, ref) {
    const slash = path.lastIndexOf('/');
    const dir = slash === -1 ? '' : path.slice(0, slash);
    const name = path.slice(slash + 1);
    const apiPath = `${repoPath}/contents/${dir ? encodePath(dir) : ''}`;
    const res = await send('GET', apiPath, { query: { ref } });
    if (res.status === 404) return null;
    if (!res.ok) throw failure('GET', apiPath, res);
    const entry = Array.isArray(res.data) ? res.data.find((e) => e && e.name === name) : undefined;
    if (!entry) return null;
    if (entry.type !== 'file') throw new Error(`${path} is not a file`);
    return expectSha(entry.sha, 'blob sha');
  }

  /** { text, blobSha } (or { bytes, blobSha } with binary) of a file at `ref`, or null when it does not exist. */
  async function getContents(path, ref, { binary = false } = {}) {
    assertRepoPath(path);
    const apiPath = `${repoPath}/contents/${encodePath(path)}`;
    const res = await send('GET', apiPath, { query: { ref } });
    // A missing file is null, but a missing branch ("No commit found for the ref …") is a setup error.
    if (res.status === 404) {
      if (/no commit found/i.test(githubMessage(res.data))) throw failure('GET', apiPath, res);
      return null;
    }
    let sha;
    let b64;
    if (res.ok) {
      const d = res.data;
      if (!d || Array.isArray(d) || d.type !== 'file') throw new Error(`${path} is not a file`);
      sha = expectSha(d.sha, 'blob sha');
      // Files of 1-100 MB come with encoding "none" and no content: read the blob instead.
      if (d.encoding === 'base64' && typeof d.content === 'string' && (d.content !== '' || d.size === 0)) b64 = d.content;
    } else if (res.status === 403 && isTooLarge(res.data)) {
      sha = await shaFromListing(path, ref);
      if (!sha) return null;
    } else {
      throw failure('GET', apiPath, res);
    }
    if (b64 === undefined) {
      const blob = await getJson('GET', `${repoPath}/git/blobs/${sha}`);
      if (blob.encoding !== 'base64' || typeof blob.content !== 'string') {
        throw new GitHubError('github_unavailable', `GET blob of ${path}: unexpected response`);
      }
      b64 = blob.content;
    }
    let bytes;
    try {
      bytes = base64ToBytes(b64);
    } catch {
      throw new GitHubError('github_unavailable', `${path}: GitHub sent content that is not base64`);
    }
    return binary ? { bytes, blobSha: sha } : { text: decodeUtf8(bytes, path), blobSha: sha };
  }

  const commitUrl = (sha) => `https://github.com/${owner}/${repo}/commit/${sha}`;

  /** { text, blobSha } of a file on the branch head, or null when it does not exist. */
  function readFile(path) {
    return getContents(path, branch);
  }

  const parentShas = (commit) => (Array.isArray(commit?.parents) ? commit.parents.map((p) => p && p.sha).filter(Boolean) : []);

  /**
   * True when `commitSha` is in the history of the branch head `headSha`: a ref update whose
   * answer was lost has landed. The head itself, and its parent (from `head`, the head's commit
   * object, when given) are seen at once. Anything older is asked of the compare API, with BASE
   * the branch head and HEAD our commit (GET /compare/{headSha}...{commitSha}): "behind" means
   * the head ref is behind the base ref (GitHub's ComparisonStatus), so with ahead_by 0 every
   * commit of ours is in the branch; "identical" is the head itself. "ahead" (the branch is still
   * before our commit) and "diverged" (other saves landed instead) mean it did not land.
   * Any failure of that request means "unknown", which is false: the next attempt then applies
   * the change again on the fresh head, and apply() reads the content there, so a change that did
   * land is found stored and is never written twice (only the answer is less precise).
   */
  async function inBranchHistory(commitSha, headSha, head = null) {
    if (headSha === commitSha) return true;
    if (head && parentShas(head).includes(commitSha)) return true;
    try {
      const comparison = await getJson('GET', `${repoPath}/compare/${headSha}...${commitSha}`);
      return (comparison.status === 'behind' || comparison.status === 'identical') && comparison.ahead_by === 0;
    } catch {
      return false;
    }
  }

  /** inBranchHistory against the branch head read now. Any error means "unknown", which is false. */
  async function landed(commitSha) {
    try {
      const ref = await getJson('GET', `${repoPath}/git/ref/heads/${encodePath(branch)}`);
      return await inBranchHistory(commitSha, expectSha(ref.object?.sha, 'ref sha'));
    } catch {
      return false;
    }
  }

  /**
   * Builds and pushes one commit. apply({ readAt, existsAt, shaAt, headSha, attempt }) returns
   * { files: [{ path, text } | { path, base64 } | { path, delete: true }], result }.
   * readAt(path, { binary }) reads at the attempt's head; existsAt(path) says whether a file is
   * there, and shaAt(path) gives its git blob sha (or null), both from its folder's listing,
   * without downloading it. Errors thrown by apply
   * (ConflictError, ValidationError, FormatError, …) propagate at once and are never retried.
   * Resolves to { commitSha, commitUrl, result }.
   */
  async function commitChanges({ message, apply, maxAttempts = 4 } = {}) {
    if (typeof message !== 'string' || !message.trim()) throw new TypeError('commitChanges needs a commit message');
    if (typeof apply !== 'function') throw new TypeError('commitChanges needs an apply function');
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new TypeError('maxAttempts must be an integer from 1 to 10');
    ensureSettings();
    const branchPath = encodePath(branch);
    const refsPath = `${repoPath}/git/refs/heads/${branchPath}`;
    // The last commit whose ref update got no clear answer, and how that attempt failed.
    let unclear = null; // { outcome, error }
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) await attemptPause();
      const ref = await getJson('GET', `${repoPath}/git/ref/heads/${branchPath}`);
      const headSha = expectSha(ref.object?.sha, 'ref sha');
      if (unclear && headSha === unclear.outcome.commitSha) return unclear.outcome;
      const head = await getJson('GET', `${repoPath}/git/commits/${headSha}`);
      // Our last commit may be further down when other saves landed on top during the pause.
      if (unclear && (await inBranchHistory(unclear.outcome.commitSha, headSha, head))) return unclear.outcome;
      unclear = null;
      const baseTreeSha = expectSha(head.tree?.sha, 'tree sha');

      const shaAt = async (path) => {
        assertRepoPath(path);
        return shaFromListing(path, headSha);
      };
      const existsAt = async (path) => (await shaAt(path)) !== null;
      const plan = await apply({ readAt: (path, options) => getContents(path, headSha, options), existsAt, shaAt, headSha, attempt });
      const files = checkPlan(plan);

      const tree = [];
      for (const file of files) {
        if (file.kind === 'base64') {
          const blob = await getJson('POST', `${repoPath}/git/blobs`, { body: { content: file.base64, encoding: 'base64' } });
          tree.push({ path: file.path, mode: '100644', type: 'blob', sha: expectSha(blob.sha, 'blob sha') });
        } else if (file.kind === 'delete') {
          tree.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
        } else {
          tree.push({ path: file.path, mode: '100644', type: 'blob', content: file.text });
        }
      }
      const newTree = await getJson('POST', `${repoPath}/git/trees`, { body: { base_tree: baseTreeSha, tree } });
      const commit = await getJson('POST', `${repoPath}/git/commits`, {
        body: { message, tree: expectSha(newTree.sha, 'tree sha'), parents: [headSha] },
      });
      const commitSha = expectSha(commit.sha, 'commit sha');
      const outcome = { commitSha, commitUrl: commitUrl(commitSha), result: plan.result };

      let update;
      try {
        update = await send('PATCH', refsPath, { body: { sha: commitSha, force: false } });
      } catch (err) {
        // No answer, twice: GitHub may still have moved the branch. The next attempt looks first.
        unclear = { outcome, error: err };
        continue;
      }
      if (update.ok) return outcome;
      if (update.status === 422 && isNotFastForward(update.data)) {
        // The branch moved. Usually another save, but a lost answer to our own update followed by
        // the retry of the same update looks the same: the next attempt looks before re-applying.
        unclear = { outcome, error: new GitHubError('busy', `the branch kept moving; gave up after ${maxAttempts} attempts`, { githubStatus: 422 }) };
        continue;
      }
      if (update.status >= 500 || isTransientRefusal(update.status, update.data)) {
        unclear = { outcome, error: failure('PATCH', refsPath, update) };
        continue;
      }
      throw failure('PATCH', refsPath, update); // branch protection and other refusals: github_auth
    }
    if (unclear && (await landed(unclear.outcome.commitSha))) return unclear.outcome;
    throw unclear ? unclear.error : new GitHubError('busy', `gave up after ${maxAttempts} attempts`);
  }

  return Object.freeze({ readFile, commitChanges });
}
