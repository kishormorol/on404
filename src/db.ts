import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkSqlSafety } from './safety.ts';

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface TableColumnInfo {
  name: string;
  type: string;
  notnull: number;
  pk: number;
  dflt_value: string | null;
}

export interface TableSummary {
  name: string;
  rowCount: number;
  columns: TableColumnInfo[];
}

interface RawStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes?: number | bigint; lastInsertRowid?: number | bigint };
}

interface RawSqliteDb {
  exec(sql: string): void;
  prepare(sql: string): RawStatement;
  close(): void;
}

function openRawSqlite(filename: string): RawSqliteDb {
  const req = createRequire(import.meta.url);
  // Prefer bun:sqlite when running under Bun, otherwise Node's built-in node:sqlite
  if (typeof (globalThis as Record<string, unknown>).Bun !== 'undefined') {
    const bunSqlite = req('bun:sqlite') as { Database: new (f: string) => RawSqliteDb };
    return new bunSqlite.Database(filename);
  }
  const nodeSqlite = req('node:sqlite') as { DatabaseSync: new (f: string) => RawSqliteDb };
  return new nodeSqlite.DatabaseSync(filename);
}

export class On404Database {
  private readonly raw: RawSqliteDb;
  readonly filename: string;
  private migrationQueue: Promise<void> = Promise.resolve();

  constructor(filename: string) {
    this.filename = filename;
    if (filename !== ':memory:') {
      fs.mkdirSync(path.dirname(filename), { recursive: true });
    }
    this.raw = openRawSqlite(filename);
    this.raw.exec('PRAGMA foreign_keys = ON;');
    if (filename !== ':memory:') {
      this.raw.exec('PRAGMA journal_mode = WAL;');
    }
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS _on404_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        sql TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  }

  query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.raw.prepare(sql);
    return stmt.all(...params) as T[];
  }

  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    const stmt = this.raw.prepare(sql);
    const row = stmt.get(...params);
    return row === null || row === undefined ? undefined : (row as T);
  }

  run(sql: string, params: unknown[] = []): RunResult {
    const stmt = this.raw.prepare(sql);
    const res = stmt.run(...params);
    const rawId = res.lastInsertRowid ?? 0;
    const safeId =
      typeof rawId === 'bigint' && rawId <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(rawId)
        : rawId;
    return {
      changes: Number(res.changes ?? 0),
      lastInsertRowid: safeId,
    };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        // ignore rollback error if transaction already aborted
      }
      throw err;
    }
  }

  /**
   * Serializes schema migrations through a single mutex and rolls back atomically on error.
   */
  applyMigration(name: string, sql: string): Promise<void> {
    const trimmed = sql.trim();
    if (!trimmed) return Promise.resolve();

    const safety = checkSqlSafety(trimmed);
    if (!safety.ok) {
      return Promise.reject(new Error(`Unsafe SQL migration: ${safety.violations.join('; ')}`));
    }

    const next = this.migrationQueue.then(() => {
      this.transaction(() => {
        this.raw.exec(trimmed);
        this.run('INSERT INTO _on404_migrations (name, sql) VALUES (?, ?)', [name, trimmed]);
      });
    });

    // Keep queue alive even if one migration rejects
    this.migrationQueue = next.catch(() => undefined);
    return next;
  }

  listTables(): TableSummary[] {
    const rows = this.query<{ name: string }>(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_on404_%'
       ORDER BY name ASC`,
    );
    return rows.map((row) => {
      const safeName = row.name.replace(/"/g, '""');
      const countRow = this.get<{ count: number }>(`SELECT COUNT(*) AS count FROM "${safeName}"`);
      const columns = this.query<TableColumnInfo>(`PRAGMA table_info("${safeName}")`);
      return {
        name: row.name,
        rowCount: Number(countRow?.count ?? 0),
        columns,
      };
    });
  }

  getTableRows(tableName: string, limit = 100): Record<string, unknown>[] {
    const exists = this.get<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
      [tableName],
    );
    if (!exists) {
      throw new Error(`Table "${tableName}" does not exist`);
    }
    const safeName = tableName.replace(/"/g, '""');
    return this.query<Record<string, unknown>>(
      `SELECT * FROM "${safeName}" LIMIT ?`,
      [Math.max(1, Math.min(limit, 500))],
    );
  }

  getSchemaSummary(): string {
    const defs = this.query<{ sql: string }>(
      `SELECT sql FROM sqlite_master
       WHERE type IN ('table', 'index')
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_on404_%'
         AND sql IS NOT NULL
       ORDER BY type DESC, name ASC`,
    );
    return defs.map((d) => `${d.sql};`).join('\n\n');
  }

  /**
   * Creates an ephemeral in-memory copy of the current schema + sample rows
   * so newly compiled routes can be smoke-tested safely before mutating dev.db.
   */
  cloneToMemory(): On404Database {
    const mem = new On404Database(':memory:');
    const schemaSql = this.getSchemaSummary();
    if (schemaSql.trim()) {
      mem.exec(schemaSql);
    }
    for (const table of this.listTables()) {
      const safeName = table.name.replace(/"/g, '""');
      const rows = this.query<Record<string, unknown>>(`SELECT * FROM "${safeName}" LIMIT 25`);
      if (rows.length === 0) continue;
      const cols = Object.keys(rows[0]);
      const colList = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      for (const row of rows) {
        mem.run(
          `INSERT OR IGNORE INTO "${safeName}" (${colList}) VALUES (${placeholders})`,
          cols.map((c) => row[c]),
        );
      }
    }
    return mem;
  }

  close(): void {
    this.raw.close();
  }
}
