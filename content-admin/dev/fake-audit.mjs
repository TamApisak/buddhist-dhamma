// An in-memory audit log for tests and the dev server (DESIGN.md §12 and §14).
//
// createFakeAudit() returns a stub with the same three async methods as the
// AuditLog Durable Object stub (append, recent, countSince), backed by the real
// AuditCore over a Map. Results are structured-cloned, like values over RPC.

import { AuditCore } from '../src/audit.js';

/**
 * A Map-backed subset of the Durable Object storage API: get, put, delete and
 * list({ prefix, start, end, limit, reverse }). `start` is inclusive and `end`
 * exclusive; keys sort ascending. Values are copied in and out.
 */
export function createMemoryStorage() {
  const data = new Map();
  const copy = (value) => (value === undefined ? undefined : structuredClone(value));
  return {
    data,
    async get(key) {
      if (Array.isArray(key)) {
        const found = new Map();
        for (const k of key) if (data.has(k)) found.set(k, copy(data.get(k)));
        return found;
      }
      return copy(data.get(key));
    },
    async put(key, value) {
      if (key !== null && typeof key === 'object') {
        for (const [k, v] of Object.entries(key)) data.set(k, copy(v));
        return;
      }
      data.set(key, copy(value));
    },
    async delete(key) {
      if (Array.isArray(key)) {
        let deleted = 0;
        for (const k of key) if (data.delete(k)) deleted++;
        return deleted;
      }
      return data.delete(key);
    },
    async list({ prefix, start, end, limit, reverse } = {}) {
      let keys = [...data.keys()].sort();
      if (prefix !== undefined) keys = keys.filter((k) => k.startsWith(prefix));
      if (start !== undefined) keys = keys.filter((k) => k >= start);
      if (end !== undefined) keys = keys.filter((k) => k < end);
      if (reverse) keys.reverse();
      if (limit !== undefined) keys = keys.slice(0, limit);
      return new Map(keys.map((k) => [k, copy(data.get(k))]));
    },
  };
}

/**
 * @param {{ now?: () => number }} [options] clock in milliseconds (default Date.now)
 */
export function createFakeAudit({ now = () => Date.now() } = {}) {
  const storage = createMemoryStorage();
  const core = new AuditCore(storage, now);
  return {
    async append(entry) {
      return structuredClone(await core.append(structuredClone(entry)));
    },
    async recent(limit) {
      return structuredClone(await core.recent(limit));
    },
    async countSince(email, sinceMs) {
      return core.countSince(email, sinceMs);
    },
    /** For tests: the raw storage behind the stub. */
    storage,
  };
}
