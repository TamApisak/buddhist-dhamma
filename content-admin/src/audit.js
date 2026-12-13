// Audit log core (DESIGN.md §12): who changed what, and the write rate limit.
//
// Pure logic over a small subset of the Durable Object storage API
// (get, put, delete, list({ prefix, limit, start, end, reverse })), so it runs in
// the Durable Object (src/audit-do.js) and in Node tests (dev/fake-audit.mjs).
//
// Keys are 'e:' + String(9e15 - atMs).padStart(16, '0') + ':' + 8 random hex
// characters. The time part shrinks as time passes, so an ascending list returns
// the newest entries first. The log holds editors' emails and stays private.

const PREFIX = 'e:';
const PREFIX_END = 'e;'; // the first key after every 'e:…' key (';' follows ':')
const KEY_BASE = 9e15;

/** Entries older than this are pruned. */
export const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;
/** At most this many old entries are deleted per append. */
export const PRUNE_BATCH = 100;

const KINDS = new Set(['teachers', 'academic', 'journals', 'media', 'activities', 'articles', 'teachings', 'club-journal',
  'home-banner', 'site-text', 'page-text', 'journal-text']);
const ACTIONS = new Set(['create', 'update', 'delete', 'photo', 'photo-delete']);
const PAGE_SIZE = 256;

/** The fixed-width time part of a key. */
function timePart(atMs) {
  return String(KEY_BASE - atMs).padStart(16, '0');
}

/** The storage key of an entry written at `atMs`, with `suffix` (8 hex chars). */
export function auditKey(atMs, suffix) {
  return PREFIX + timePart(atMs) + ':' + suffix;
}

function randomSuffix() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function cleanString(value, max) {
  return (typeof value === 'string' ? value : String(value ?? '')).trim().slice(0, max);
}

export class AuditCore {
  /**
   * @param {object} storage Durable Object storage, or the Map-backed fake
   * @param {() => number} [now] clock in milliseconds
   */
  constructor(storage, now = () => Date.now()) {
    this.storage = storage;
    this.now = now;
  }

  /**
   * Stores one entry `{ at, email, kind, id, action, commitSha, note? }` and prunes
   * old entries. Returns the stored entry.
   */
  async append({ email, kind, id, action, commitSha, note } = {}) {
    if (!KINDS.has(kind)) throw new TypeError('audit: unknown kind');
    if (!ACTIONS.has(action)) throw new TypeError('audit: unknown action');
    const atMs = Math.floor(this.now());
    const entry = {
      at: new Date(atMs).toISOString(),
      email: cleanString(email, 320).toLowerCase(),
      kind,
      id: cleanString(id, 120),
      action,
      commitSha: commitSha ? cleanString(commitSha, 64) : null,
    };
    const cleanNote = note ? cleanString(note, 300) : '';
    if (cleanNote) entry.note = cleanNote;
    await this.storage.put(auditKey(atMs, randomSuffix()), entry);
    await this.prune(atMs);
    return entry;
  }

  /** Deletes up to PRUNE_BATCH entries written before `atMs - RETENTION_MS`. */
  async prune(atMs = this.now()) {
    const cutoff = Math.floor(atMs) - RETENTION_MS;
    // Entries before the cutoff have a time part of at least timePart(cutoff - 1).
    const old = await this.storage.list({ start: PREFIX + timePart(cutoff - 1), end: PREFIX_END, limit: PRUNE_BATCH });
    const keys = [...old.keys()];
    if (keys.length > 0) await this.storage.delete(keys);
    return keys.length;
  }

  /**
   * Deletes every entry older than the retention period, in batches (the Durable Object's daily
   * alarm runs this, so an idle log is still emptied on time). Returns how many it deleted.
   */
  async pruneAll(atMs = this.now(), maxBatches = 1000) {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const deleted = await this.prune(atMs);
      total += deleted;
      if (deleted < PRUNE_BATCH) break;
    }
    return total;
  }

  /** True when the log holds at least one entry (of any age). */
  async hasEntries() {
    return (await this.storage.list({ prefix: PREFIX, limit: 1 })).size > 0;
  }

  /**
   * The newest entries, newest first, never older than the retention period (old entries left
   * over between prunes are not shown, and a batch of them is deleted here too).
   */
  async recent(limit = 50) {
    const n = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 1000) : 50;
    const atMs = Math.floor(this.now());
    await this.prune(atMs);
    const end = PREFIX + timePart(atMs - RETENTION_MS) + ';';
    const page = await this.storage.list({ start: PREFIX, end, limit: n });
    return [...page.values()];
  }

  /**
   * Counts the entries of `email` written at or after `sinceMs`. It scans from the
   * newest entry and stops at `sinceMs`, so older entries are never read.
   */
  async countSince(email, sinceMs) {
    if (!Number.isFinite(sinceMs)) throw new TypeError('audit: sinceMs must be a number');
    const who = cleanString(email, 320).toLowerCase();
    // Entries at or after sinceMs have a time part of at most timePart(sinceMs).
    const end = PREFIX + timePart(Math.ceil(sinceMs)) + ';';
    let start = PREFIX;
    let count = 0;
    for (;;) {
      const page = await this.storage.list({ start, end, limit: PAGE_SIZE });
      let lastKey = null;
      for (const [key, entry] of page) {
        lastKey = key;
        if (entry && entry.email === who) count++;
      }
      if (lastKey === null || page.size < PAGE_SIZE) break;
      start = lastKey + '\u0000'; // the next key after lastKey
    }
    return count;
  }
}
