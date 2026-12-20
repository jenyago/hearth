/** SQLite storage on Node's built-in driver: WAL, foreign keys, versioned schema. */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { z } from "zod";

const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE circles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE members (
    id TEXT PRIMARY KEY,
    circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    detail TEXT NOT NULL,
    is_owner INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    lat REAL,
    lng REAL,
    accuracy REAL,
    speed REAL NOT NULL DEFAULT 0,
    battery INTEGER,
    sharing INTEGER NOT NULL DEFAULT 1,
    place_id TEXT,
    location_at INTEGER,
    trail TEXT NOT NULL DEFAULT '[]',
    joined_at INTEGER NOT NULL,
    last_ping_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX members_circle ON members(circle_id);
  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    hint TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    max_uses INTEGER NOT NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    revoked_at INTEGER
  );
  CREATE INDEX invites_circle ON invites(circle_id);
  CREATE TABLE places (
    circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    radius INTEGER NOT NULL,
    PRIMARY KEY (circle_id, id)
  );
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    member_id TEXT NOT NULL,
    member_name TEXT NOT NULL,
    at INTEGER NOT NULL,
    place_id TEXT,
    place_name TEXT,
    note TEXT
  );
  CREATE INDEX events_circle ON events(circle_id, seq);
  CREATE TABLE checkins (
    id TEXT PRIMARY KEY,
    circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
    from_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    to_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX checkins_circle ON checkins(circle_id);
  `,
];

export interface Database {
  run(sql: string, ...params: SQLInputValue[]): number;
  get<T>(schema: z.ZodType<T>, sql: string, ...params: SQLInputValue[]): T | undefined;
  all<T>(schema: z.ZodType<T>, sql: string, ...params: SQLInputValue[]): T[];
  transaction<T>(work: () => T): T;
  close(): void;
}

export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sqlite = new DatabaseSync(path);
  sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  migrate(sqlite);

  return {
    run: (sql, ...params) => Number(sqlite.prepare(sql).run(...params).changes),
    get: (schema, sql, ...params) => {
      const row = sqlite.prepare(sql).get(...params);
      return row === undefined ? undefined : schema.parse(row);
    },
    all: (schema, sql, ...params) =>
      sqlite
        .prepare(sql)
        .all(...params)
        .map((row) => schema.parse(row)),
    transaction: (work) => {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => sqlite.close(),
  };
}

function migrate(sqlite: DatabaseSync): void {
  const row = sqlite.prepare("PRAGMA user_version").get();
  const current = Number(row?.user_version ?? 0);
  MIGRATIONS.slice(current).forEach((sql, index) => {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      sqlite.exec(sql);
      sqlite.exec(`PRAGMA user_version = ${current + index + 1}`);
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  });
}
