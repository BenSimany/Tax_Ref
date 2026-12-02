/**
 * The database. Uses node:sqlite, which ships with Node 22.5+ and with recent
 * Electron, so there is no native module to build (spec 11, stage 5).
 */
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import { LATEST_VERSION, MIGRATIONS } from "./migrations.js";

/**
 * Node lists this builtin only as "node:sqlite" and never as "sqlite", so
 * bundlers that strip the prefix try to resolve it from node_modules and fail.
 * Loading it through createRequire keeps it a runtime lookup of the real
 * builtin. The type import above is erased, so it costs nothing.
 */
const { DatabaseSync: SqliteDatabase } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => DatabaseSync;
};

export class StoreError extends Error {}

export type Db = DatabaseSync;

/** Opens a database and brings it to the latest schema version. */
export function openDatabase(path: string): Db {
  const db = new SqliteDatabase(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  migrate(db);
  return db;
}

export function openInMemoryDatabase(): Db {
  return openDatabase(":memory:");
}

function currentVersion(db: Db): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  return Number(row?.user_version ?? 0);
}

export function migrate(db: Db): number {
  let version = currentVersion(db);
  for (const migration of MIGRATIONS) {
    if (migration.version <= version) continue;
    db.exec("BEGIN");
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw new StoreError(`migration ${migration.version} (${migration.name}) failed`, { cause });
    }
    version = migration.version;
  }
  if (version !== LATEST_VERSION) {
    throw new StoreError(`database is at version ${version}, expected ${LATEST_VERSION}`);
  }
  return version;
}

/**
 * Runs `body` in a transaction. Every command that changes data must go through
 * this, so the change and its audit event land together or not at all (spec 3.3).
 */
export function inTransaction<T>(db: Db, body: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = body();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // A failed rollback must not mask the original error.
    }
    throw error;
  }
}
