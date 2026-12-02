// The AuditLog Durable Object (DESIGN.md §12): a thin RPC wrapper around AuditCore.
//
// SQLite-backed (migration `new_sqlite_classes = ["AuditLog"]`), which the Workers
// Free plan allows. It uses the asynchronous key-value methods of ctx.storage
// (get, put, delete, list) and its alarm, which SQLite-backed objects support. Public
// methods are called over Workers RPC (compatibility date 2024-04-03 or later); their
// arguments and results are plain, structured-clonable values.
//
// Retention: entries older than 365 days are deleted by a daily alarm, armed whenever an
// entry is stored and re-armed while any entry remains, so an idle log is emptied on time
// too (each append and each history read also prune).
//
// The Worker reaches it with env.AUDIT.get(env.AUDIT.idFromName('main')).
// Tests never import this file; they use dev/fake-audit.mjs.

import { DurableObject } from 'cloudflare:workers';
import { AuditCore } from './audit.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export class AuditLog extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new AuditCore(ctx.storage);
  }

  /** Stores one entry. See AuditCore#append. */
  async append(entry) {
    const stored = await this.core.append(entry);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
    return stored;
  }

  /** The newest entries, newest first. */
  async recent(limit) {
    return this.core.recent(limit);
  }

  /** How many entries `email` wrote at or after `sinceMs`. */
  async countSince(email, sinceMs) {
    return this.core.countSince(email, sinceMs);
  }

  /** The daily alarm: delete everything past the retention period, then come back tomorrow. */
  async alarm() {
    await this.core.pruneAll();
    if (await this.core.hasEntries()) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }
}
