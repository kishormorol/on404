import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { On404Database } from './db.ts';
import type { TableSummary } from './db.ts';
import { RUNTIME_STUB_TS } from './router.ts';
import type { CompiledRouteRecord, EjectTarget } from './types.ts';

export interface EjectOptions {
  dataDir: string;
  outDir: string;
  target?: EjectTarget;
}

export interface EjectResult {
  outDir: string;
  target: EjectTarget;
  routeCount: number;
  filesWritten: string[];
  warnings: string[];
}

interface DetectedSubRoutes {
  actions: Array<{ method: string; action: string; statusValue: string }>;
  hasSummary: boolean;
  otherCustom: string[];
}

const STANDARD_SUBPATHS = new Set([
  '/',
  '/:id',
  '/stream',
  '/summary',
  '/stats',
  '/overdue',
  '/paid',
  '/pending',
  '/draft',
  '/signup',
  '/login',
  '/me',
  '/logout',
  '/publish',
]);

function readPackageSrc(fileName: string): string {
  const pkgRoot = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
  return fs.readFileSync(path.join(pkgRoot, 'src', fileName), 'utf8');
}

function actionToStatus(action: string): string {
  const map: Record<string, string> = {
    pay: 'paid',
    approve: 'approved',
    reject: 'rejected',
    cancel: 'cancelled',
    archive: 'archived',
    complete: 'completed',
    publish: 'published',
    close: 'closed',
    reopen: 'open',
  };
  return map[action.toLowerCase()] ?? action.toLowerCase();
}

export function detectCustomSubRoutes(routeCode: string): DetectedSubRoutes {
  const actions: Array<{ method: string; action: string; statusValue: string }> = [];
  const seenActions = new Set<string>();
  const otherCustom: string[] = [];
  let hasSummary = false;

  const re = /\bapp\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(routeCode)) !== null) {
    const method = m[1].toUpperCase();
    const subPath = m[2];
    if (subPath === '/summary' || subPath === '/stats') {
      hasSummary = true;
      continue;
    }
    const actionMatch = /^\/:id\/([a-zA-Z0-9_-]+)$/.exec(subPath);
    if (actionMatch && (method === 'POST' || method === 'PATCH' || method === 'PUT')) {
      const action = actionMatch[1];
      const key = `${method}:${action}`;
      if (!seenActions.has(key)) {
        seenActions.add(key);
        actions.push({ method, action, statusValue: actionToStatus(action) });
      }
      continue;
    }
    if (!STANDARD_SUBPATHS.has(subPath)) {
      const label = `${method} ${subPath}`;
      if (!otherCustom.includes(label)) otherCustom.push(label);
    }
  }

  return { actions, hasSummary, otherCustom };
}

export const VALID_EJECT_TARGETS: readonly EjectTarget[] = [
  'hono-sqlite',
  'hono-postgres',
  'fastapi-sqlite',
  'fastapi-postgres',
];

export function sqliteDdlToPostgres(sqliteSql: string): string {
  return sqliteSql
    .replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'SERIAL PRIMARY KEY')
    .replace(/DEFAULT\s+\(datetime\('now'\)\)/gi, 'DEFAULT NOW()')
    .replace(/\bREAL\b/g, 'DOUBLE PRECISION');
}

const STANDALONE_SQLITE_DB_TS = `import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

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

function openSqlite(filename: string): RawSqliteDb {
  const req = createRequire(import.meta.url);
  if (typeof (globalThis as Record<string, unknown>).Bun !== 'undefined') {
    const bunSqlite = req('bun:sqlite') as { Database: new (f: string) => RawSqliteDb };
    return new bunSqlite.Database(filename);
  }
  const nodeSqlite = req('node:sqlite') as { DatabaseSync: new (f: string) => RawSqliteDb };
  return new nodeSqlite.DatabaseSync(filename);
}

export class AppDatabase {
  private readonly raw: RawSqliteDb;

  constructor(filename: string) {
    if (filename !== ':memory:') {
      fs.mkdirSync(path.dirname(filename), { recursive: true });
    }
    this.raw = openSqlite(filename);
    this.raw.exec('PRAGMA foreign_keys = ON;');
    if (filename !== ':memory:') {
      this.raw.exec('PRAGMA journal_mode = WAL;');
    }
  }

  query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    const row = this.raw.prepare(sql).get(...params);
    return row === null || row === undefined ? undefined : (row as T);
  }

  run(sql: string, params: unknown[] = []): { changes: number; lastInsertRowid: number | bigint } {
    const res = this.raw.prepare(sql).run(...params);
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
      try { this.raw.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  close(): void {
    this.raw.close();
  }
}
`;

const STANDALONE_PG_DB_TS = `import pg from 'pg';

export class PostgresDatabase {
  private readonly pool: pg.Pool;

  constructor(connectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/app') {
    this.pool = new pg.Pool({ connectionString });
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.pool.query(sql, params);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const res = await this.pool.query(sql, params);
    return (res.rows[0] as T | undefined) ?? undefined;
  }

  async run(sql: string, params: unknown[] = []): Promise<{ rowCount: number; rows: Record<string, unknown>[] }> {
    const res = await this.pool.query(sql, params);
    return { rowCount: res.rowCount ?? 0, rows: res.rows as Record<string, unknown>[] };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
`;

function buildPostgresRouteTs(
  route: CompiledRouteRecord,
  table: TableSummary | undefined,
  custom: DetectedSubRoutes,
): string {
  if (route.resource === 'auth') {
    return `import type { Hono } from 'hono';
import type { PgRouteContext } from '../runtime.ts';

export function register(app: Hono, ctx: PgRouteContext): void {
  app.post('/signup', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: string; password?: string; name?: string };
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const name = String(body.name ?? email.split('@')[0] ?? 'User').trim();
    if (!email || password.length < 4) return c.json({ error: 'Valid email and password required' }, 400);
    const existing = await ctx.db.get('SELECT id FROM users WHERE email = $1', [email]);
    if (existing) return c.json({ error: 'Email already registered' }, 409);
    const hash = ctx.auth.hashPassword(password);
    const user = await ctx.db.get<{ id: number; email: string; name: string }>(
      'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
      [email, name, hash],
    );
    const token = ctx.auth.signToken(user!);
    return c.json({ user, token }, 201);
  });

  app.post('/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: string; password?: string };
    const email = String(body.email ?? '').trim().toLowerCase();
    const row = await ctx.db.get<{ id: number; email: string; name: string; password_hash: string }>(
      'SELECT id, email, name, password_hash FROM users WHERE email = $1',
      [email],
    );
    if (!row || !ctx.auth.verifyPassword(String(body.password ?? ''), row.password_hash)) {
      return c.json({ error: 'Invalid credentials' }, 401);
    }
    const user = { id: row.id, email: row.email, name: row.name };
    return c.json({ user, token: ctx.auth.signToken(user) });
  });

  app.get('/me', (c) => {
    const user = ctx.auth.extractUserFromHeaders(c.req.raw.headers);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ user });
  });
}
`;
  }

  if (route.tableName === '_on404_objects') {
    return `import type { Hono } from 'hono';
import type { PgRouteContext } from '../runtime.ts';

export function register(app: Hono, ctx: PgRouteContext): void {
  app.get('/', (c) => c.json(ctx.storage.list('${route.resource}')));
  app.post('/', async (c) => {
    const form = await c.req.formData();
    let uploaded: File | null = null;
    for (const [, v] of form.entries()) {
      if (typeof v !== 'string') { uploaded = v as File; break; }
    }
    if (!uploaded) return c.json({ error: 'Missing multipart file' }, 400);
    const stored = ctx.storage.put({
      data: new Uint8Array(await uploaded.arrayBuffer()),
      filename: uploaded.name || 'upload.bin',
      contentType: uploaded.type || 'application/octet-stream',
      bucket: '${route.resource}',
    });
    return c.json({ ...stored, url: '${route.basePath}/' + stored.id }, 201);
  });
  app.get('/:id', (c) => {
    const found = ctx.storage.get(c.req.param('id'));
    if (!found) return c.json({ error: 'Object not found' }, 404);
    const body = found.data.buffer.slice(found.data.byteOffset, found.data.byteOffset + found.data.byteLength) as ArrayBuffer;
    return new Response(body, { headers: { 'content-type': found.meta.contentType, etag: found.meta.etag } });
  });
  app.delete('/:id', (c) => {
    if (!ctx.storage.delete(c.req.param('id'))) return c.json({ error: 'Object not found' }, 404);
    return c.json({ deleted: true, id: c.req.param('id') });
  });
}
`;
  }

  const cols = (table?.columns ?? [])
    .map((c) => c.name)
    .filter((n) => n !== 'id' && n !== 'created_at');
  const colsJson = JSON.stringify(cols.length > 0 ? cols : ['name', 'status']);
  const tbl = route.tableName;
  const hasStatusCol = cols.includes('status');
  const noteComment =
    custom.otherCustom.length > 0
      ? `// NOTE: Review custom sub-routes ported from dev SQLite route: ${custom.otherCustom.join(', ')}\n`
      : '';
  const summaryHandler = custom.hasSummary
    ? `\n  app.get('/summary', async (c) => {
    const totalRow = await ctx.db.get<{ total: string }>('SELECT COUNT(*)::text AS total FROM "${tbl}"');
    return c.json({ total: Number(totalRow?.total ?? 0) });
  });\n`
    : '';
  const actionHandlers = custom.actions
    .map((a) => {
      const m = a.method.toLowerCase();
      if (hasStatusCol) {
        return `\n  app.${m}('/:id/${a.action}', async (c) => {
    const updated = await ctx.db.get('UPDATE "${tbl}" SET "status" = $1 WHERE id = $2 RETURNING *', ['${a.statusValue}', c.req.param('id')]);
    if (!updated) return c.json({ error: '${tbl} record not found' }, 404);
    ctx.realtime.publish('${tbl}', 'updated', updated);
    return c.json(updated);
  });\n`;
      }
      return `\n  app.${m}('/:id/${a.action}', async (c) => {
    const row = await ctx.db.get('SELECT * FROM "${tbl}" WHERE id = $1', [c.req.param('id')]);
    if (!row) return c.json({ error: '${tbl} record not found' }, 404);
    return c.json({ ...row, action: '${a.action}', ok: true });
  });\n`;
    })
    .join('');

  return `${noteComment}import type { Hono } from 'hono';
import type { PgRouteContext } from '../runtime.ts';

const COLUMNS: readonly string[] = ${colsJson};

export function register(app: Hono, ctx: PgRouteContext): void {
  app.get('/stream', (c) => ctx.realtime.createSseResponse('${tbl}', c.req.raw.signal));${summaryHandler}

  app.get('/', async (c) => {
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 100) || 100, 1), 500);
    const offset = Math.max(Number(c.req.query('offset') ?? 0) || 0, 0);
    const rows = await ctx.db.query('SELECT * FROM "${tbl}" ORDER BY id DESC LIMIT $1 OFFSET $2', [limit, offset]);
    return c.json(rows);
  });

  app.get('/:id', async (c) => {
    const row = await ctx.db.get('SELECT * FROM "${tbl}" WHERE id = $1', [c.req.param('id')]);
    if (!row) return c.json({ error: '${tbl} record not found' }, 404);
    return c.json(row);
  });

  app.post('/', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return c.json({ error: 'JSON body required' }, 400);
    const cols = COLUMNS.filter((k) => k in body && body[k] !== undefined);
    if (cols.length === 0) return c.json({ error: 'No valid fields provided' }, 400);
    const vals = cols.map((k) => body[k]);
    const colSql = cols.map((k) => \`"\${k}"\`).join(', ');
    const paramsSql = cols.map((_, i) => \`$\${i + 1}\`).join(', ');
    const created = await ctx.db.get(\`INSERT INTO "${tbl}" (\${colSql}) VALUES (\${paramsSql}) RETURNING *\`, vals);
    ctx.realtime.publish('${tbl}', 'created', created);
    return c.json(created, 201);
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return c.json({ error: 'JSON body required' }, 400);
    const cols = COLUMNS.filter((k) => k in body && body[k] !== undefined);
    if (cols.length === 0) return c.json({ error: 'No valid fields provided' }, 400);
    const setSql = cols.map((k, i) => \`"\${k}" = $\${i + 1}\`).join(', ');
    const updated = await ctx.db.get(
      \`UPDATE "${tbl}" SET \${setSql} WHERE id = $\${cols.length + 1} RETURNING *\`,
      [...cols.map((k) => body[k]), id],
    );
    if (!updated) return c.json({ error: '${tbl} record not found' }, 404);
    ctx.realtime.publish('${tbl}', 'updated', updated);
    return c.json(updated);
  });

  app.delete('/:id', async (c) => {
    const res = await ctx.db.run('DELETE FROM "${tbl}" WHERE id = $1', [c.req.param('id')]);
    if (res.rowCount === 0) return c.json({ error: '${tbl} record not found' }, 404);
    ctx.realtime.publish('${tbl}', 'deleted', { id: c.req.param('id') });
    return c.json({ deleted: true, id: c.req.param('id') });
  });${actionHandlers}
}
`;
}

function buildFastApiRoutePy(
  route: CompiledRouteRecord,
  table: TableSummary | undefined,
  isPostgres: boolean,
  custom: DetectedSubRoutes,
): string {
  const placeholder = isPostgres ? '%s' : '?';

  if (route.resource === 'auth') {
    return `from fastapi import APIRouter, HTTPException, Request, Response
from app.auth import extract_user, hash_password, sign_token, verify_password
from app.db import db

router = APIRouter(prefix="${route.basePath}", tags=["auth"])


@router.post("/signup", status_code=201)
def signup(payload: dict, response: Response):
    email = str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    name = str(payload.get("name") or email.split("@")[0] or "User").strip()
    if not email or len(password) < 4:
        raise HTTPException(status_code=400, detail="Valid email and password (min 4 chars) required")
    existing = db.query_one("SELECT id FROM users WHERE email = ${placeholder}", (email,))
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")
    pw_hash = hash_password(password)
    row_id = db.execute_insert(
        "INSERT INTO users (email, name, password_hash) VALUES (${placeholder}, ${placeholder}, ${placeholder})",
        (email, name, pw_hash),
    )
    user = {"id": row_id, "email": email, "name": name}
    token = sign_token(user)
    response.set_cookie("on404_token", token, httponly=True, samesite="lax")
    return {"user": user, "token": token}


@router.post("/login")
def login(payload: dict, response: Response):
    email = str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    row = db.query_one("SELECT id, email, name, password_hash FROM users WHERE email = ${placeholder}", (email,))
    if not row or not verify_password(password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    user = {"id": row["id"], "email": row["email"], "name": row["name"]}
    token = sign_token(user)
    response.set_cookie("on404_token", token, httponly=True, samesite="lax")
    return {"user": user, "token": token}


@router.get("/me")
def me(request: Request):
    user = extract_user(request.headers.get("authorization"), request.cookies.get("on404_token"))
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    return {"user": user}
`;
  }

  if (route.tableName === '_on404_objects') {
    return `from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from app.realtime import realtime
from app.storage import storage

router = APIRouter(prefix="${route.basePath}", tags=["${route.resource}"])
BUCKET = "${route.resource}"


@router.get("")
def list_objects():
    items = storage.list_objects(BUCKET)
    return [{**obj, "url": f"${route.basePath}/{obj['id']}"} for obj in items]


@router.get("/stream")
async def stream_events():
    return realtime.sse_response(BUCKET)


@router.post("", status_code=201)
async def upload_file(file: UploadFile = File(...)):
    data = await file.read()
    meta = storage.put(
        data=data,
        filename=file.filename or "upload.bin",
        content_type=file.content_type or "application/octet-stream",
        bucket=BUCKET,
    )
    payload = {**meta, "url": f"${route.basePath}/{meta['id']}"}
    await realtime.publish(BUCKET, "uploaded", payload)
    return payload


@router.get("/{object_id}")
def get_object(object_id: str):
    found = storage.get(object_id)
    if not found:
        raise HTTPException(status_code=404, detail="Object not found")
    meta, data = found
    return Response(
        content=data,
        media_type=meta["contentType"],
        headers={"ETag": meta["etag"], "Content-Disposition": f'inline; filename="{meta["filename"]}"'},
    )


@router.delete("/{object_id}")
async def delete_object(object_id: str):
    if not storage.delete(object_id):
        raise HTTPException(status_code=404, detail="Object not found")
    await realtime.publish(BUCKET, "deleted", {"id": object_id})
    return {"deleted": True, "id": object_id}
`;
  }

  const cols = (table?.columns ?? [])
    .map((c) => c.name)
    .filter((n) => n !== 'id' && n !== 'created_at');
  const colListPy = JSON.stringify(cols.length > 0 ? cols : ['name', 'status']);
  const tbl = route.tableName;
  const hasStatusCol = cols.includes('status');
  const noteComment =
    custom.otherCustom.length > 0
      ? `# NOTE: Review custom sub-routes ported from dev SQLite route: ${custom.otherCustom.join(', ')}\n`
      : '';
  const summaryRoutePy = custom.hasSummary
    ? `\n\n@router.get("/summary")
def summary_${tbl}():
    row = db.query_one('SELECT COUNT(*) AS total FROM "${tbl}"')
    return {"total": int(row["total"]) if row else 0}`
    : '';
  const actionRoutesPy = custom.actions
    .map((a) => {
      const m = a.method.toLowerCase();
      const fn = `action_${tbl}_${a.action.replace(/[^a-zA-Z0-9_]/g, '_')}`;
      if (hasStatusCol) {
        return `\n\n@router.${m}("/{item_id}/${a.action}")
async def ${fn}(item_id: int):
    changed = db.execute('UPDATE "${tbl}" SET "status" = ${placeholder} WHERE id = ${placeholder}', ("${a.statusValue}", item_id))
    if changed == 0:
        raise HTTPException(status_code=404, detail="${tbl} record not found")
    updated = db.query_one('SELECT * FROM "${tbl}" WHERE id = ${placeholder}', (item_id,))
    await realtime.publish("${tbl}", "updated", updated)
    return updated`;
      }
      return `\n\n@router.${m}("/{item_id}/${a.action}")
def ${fn}(item_id: int):
    row = db.query_one('SELECT * FROM "${tbl}" WHERE id = ${placeholder}', (item_id,))
    if not row:
        raise HTTPException(status_code=404, detail="${tbl} record not found")
    return {**row, "action": "${a.action}", "ok": True}`;
    })
    .join('');

  return `${noteComment}from fastapi import APIRouter, HTTPException, Query
from app.db import db
from app.realtime import realtime

router = APIRouter(prefix="${route.basePath}", tags=["${tbl}"])
COLUMNS = ${colListPy}


@router.get("/stream")
async def stream_${tbl}():
    return realtime.sse_response("${tbl}")${summaryRoutePy}


@router.get("")
def list_${tbl}(limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
    return db.query_all(
        'SELECT * FROM "${tbl}" ORDER BY id DESC LIMIT ${placeholder} OFFSET ${placeholder}',
        (limit, offset),
    )


@router.get("/{item_id}")
def get_${tbl}(item_id: int):
    row = db.query_one('SELECT * FROM "${tbl}" WHERE id = ${placeholder}', (item_id,))
    if not row:
        raise HTTPException(status_code=404, detail="${tbl} record not found")
    return row


@router.post("", status_code=201)
async def create_${tbl}(payload: dict):
    cols = [c for c in COLUMNS if c in payload and payload[c] is not None]
    if not cols:
        raise HTTPException(status_code=400, detail=f"Provide at least one field: {', '.join(COLUMNS)}")
    col_sql = ", ".join(f'"{c}"' for c in cols)
    ph_sql = ", ".join("${placeholder}" for _ in cols)
    vals = tuple(payload[c] for c in cols)
    new_id = db.execute_insert(f'INSERT INTO "${tbl}" ({col_sql}) VALUES ({ph_sql})', vals)
    created = db.query_one('SELECT * FROM "${tbl}" WHERE id = ${placeholder}', (new_id,))
    await realtime.publish("${tbl}", "created", created)
    return created


@router.patch("/{item_id}")
async def update_${tbl}(item_id: int, payload: dict):
    existing = db.query_one('SELECT * FROM "${tbl}" WHERE id = ${placeholder}', (item_id,))
    if not existing:
        raise HTTPException(status_code=404, detail="${tbl} record not found")
    cols = [c for c in COLUMNS if c in payload and payload[c] is not None]
    if not cols:
        return existing
    set_sql = ", ".join(f'"{c}" = ${placeholder}' for c in cols)
    vals = tuple(payload[c] for c in cols) + (item_id,)
    db.execute(f'UPDATE "${tbl}" SET {set_sql} WHERE id = ${placeholder}', vals)
    updated = db.query_one('SELECT * FROM "${tbl}" WHERE id = ${placeholder}', (item_id,))
    await realtime.publish("${tbl}", "updated", updated)
    return updated


@router.delete("/{item_id}")
async def delete_${tbl}(item_id: int):
    changed = db.execute('DELETE FROM "${tbl}" WHERE id = ${placeholder}', (item_id,))
    if changed == 0:
        raise HTTPException(status_code=404, detail="${tbl} record not found")
    await realtime.publish("${tbl}", "deleted", {"id": item_id})
    return {"deleted": True, "id": item_id}${actionRoutesPy}
`;
}

function writeFastApiProject(
  write: (rel: string, content: string) => void,
  routes: CompiledRouteRecord[],
  tablesByName: Map<string, TableSummary>,
  customByRouteId: Map<string, DetectedSubRoutes>,
  schemaSql: string,
  isPostgres: boolean,
): void {
  const finalSchema = isPostgres ? sqliteDdlToPostgres(schemaSql) : schemaSql;

  write('app/__init__.py', '');
  write('app/routes/__init__.py', '');
  write('app/migrations/001_init.sql', finalSchema.trim() + '\n');

  write(
    'app/auth.py',
    `import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Optional

SECRET = os.environ.get("JWT_SECRET", secrets.token_hex(32)).encode("utf-8")


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
    return f"{salt}:{derived.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if ":" not in stored:
        return False
    salt, expected_hex = stored.split(":", 1)
    actual = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64).hex()
    return hmac.compare_digest(actual, expected_hex)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def sign_token(user: dict, ttl_seconds: int = 604800) -> str:
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = _b64(json.dumps({"sub": user["id"], "email": user["email"], "name": user.get("name"), "exp": int(time.time()) + ttl_seconds}).encode())
    sig = _b64(hmac.new(SECRET, f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def verify_token(token: str) -> Optional[dict]:
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header, payload, sig = parts
    expected = _b64(hmac.new(SECRET, f"{header}.{payload}".encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        return None
    padded = payload + "=" * (-len(payload) % 4)
    data = json.loads(base64.urlsafe_b64decode(padded))
    if data.get("exp", 0) < int(time.time()):
        return None
    return {"id": data["sub"], "email": data["email"], "name": data.get("name")}


def extract_user(auth_header: Optional[str], cookie_token: Optional[str]) -> Optional[dict]:
    if auth_header and auth_header.lower().startswith("bearer "):
        return verify_token(auth_header[7:].strip())
    if cookie_token:
        return verify_token(cookie_token)
    return None
`,
  );

  write(
    'app/realtime.py',
    `import asyncio
import json
from collections import defaultdict
from fastapi.responses import StreamingResponse


class RealtimeHub:
    def __init__(self) -> None:
        self._channels: dict[str, set[asyncio.Queue]] = defaultdict(set)
        self._seq = 0

    async def publish(self, channel: str, event: str, data: object) -> None:
        self._seq += 1
        frame = f"id: {self._seq}\\nevent: {event}\\ndata: {json.dumps(data)}\\n\\n"
        for q in list(self._channels.get(channel, ())):
            await q.put(frame)

    def sse_response(self, channel: str) -> StreamingResponse:
        queue: asyncio.Queue[str] = asyncio.Queue()
        self._channels[channel].add(queue)

        async def generator():
            try:
                yield f"event: connected\\ndata: {json.dumps({'channel': channel, 'ok': True})}\\n\\n"
                while True:
                    yield await queue.get()
            finally:
                self._channels[channel].discard(queue)

        return StreamingResponse(generator(), media_type="text/event-stream")


realtime = RealtimeHub()
`,
  );

  write(
    'app/storage.py',
    `import hashlib
import os
import re
import secrets
from pathlib import Path
from typing import Optional

SAFE_ID = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")


class LocalStorage:
    def __init__(self, root: str = "./data/storage") -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._meta: dict[str, dict] = {}

    def put(self, data: bytes, filename: str, content_type: str = "application/octet-stream", bucket: str = "default") -> dict:
        obj_id = f"obj_{secrets.token_hex(10)}"
        sha = hashlib.sha256(data).hexdigest()
        target = self.root / obj_id
        target.write_bytes(data)
        meta = {
            "id": obj_id,
            "bucket": bucket,
            "filename": os.path.basename(filename or "upload.bin"),
            "contentType": content_type,
            "sizeBytes": len(data),
            "sha256": sha,
            "etag": f'"{sha[:24]}"',
        }
        self._meta[obj_id] = meta
        return meta

    def get(self, obj_id: str) -> Optional[tuple[dict, bytes]]:
        if not SAFE_ID.match(obj_id) or obj_id not in self._meta:
            return None
        target = self.root / obj_id
        if not target.exists():
            return None
        return self._meta[obj_id], target.read_bytes()

    def list_objects(self, bucket: Optional[str] = None) -> list[dict]:
        items = list(self._meta.values())
        return [m for m in items if bucket is None or m["bucket"] == bucket]

    def delete(self, obj_id: str) -> bool:
        if obj_id not in self._meta:
            return False
        self._meta.pop(obj_id, None)
        target = self.root / obj_id
        if target.exists():
            target.unlink()
        return True


storage = LocalStorage()
`,
  );

  if (isPostgres) {
    write(
      'app/db.py',
      `import os
import psycopg
from psycopg.rows import dict_row


class PostgresDB:
    def __init__(self) -> None:
        self.dsn = os.environ.get("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/app")

    def _connect(self):
        return psycopg.connect(self.dsn, row_factory=dict_row)

    def exec_script(self, sql: str) -> None:
        if not sql.strip():
            return
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
            conn.commit()

    def query_all(self, sql: str, params: tuple = ()) -> list[dict]:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return list(cur.fetchall())

    def query_one(self, sql: str, params: tuple = ()):
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchone()

    def execute(self, sql: str, params: tuple = ()) -> int:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                conn.commit()
                return cur.rowcount

    def execute_insert(self, sql: str, params: tuple = ()) -> int:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(f"{sql} RETURNING id", params)
                row = cur.fetchone()
                conn.commit()
                return int(row["id"]) if row else 0


db = PostgresDB()
`,
    );
  } else {
    write(
      'app/db.py',
      `import os
import sqlite3
from pathlib import Path


class SqliteDB:
    def __init__(self) -> None:
        self.path = os.environ.get("DATABASE_URL", "./data/app.db")
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(self.path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON;")

    def exec_script(self, sql: str) -> None:
        if sql.strip():
            self.conn.executescript(sql)
            self.conn.commit()

    def query_all(self, sql: str, params: tuple = ()) -> list[dict]:
        cur = self.conn.execute(sql, params)
        return [dict(r) for r in cur.fetchall()]

    def query_one(self, sql: str, params: tuple = ()):
        cur = self.conn.execute(sql, params)
        row = cur.fetchone()
        return dict(row) if row else None

    def execute(self, sql: str, params: tuple = ()) -> int:
        cur = self.conn.execute(sql, params)
        self.conn.commit()
        return cur.rowcount

    def execute_insert(self, sql: str, params: tuple = ()) -> int:
        cur = self.conn.execute(sql, params)
        self.conn.commit()
        return int(cur.lastrowid or 0)


db = SqliteDB()
`,
    );
  }

  const imports: string[] = [];
  const includes: string[] = [];
  const testFuncs: string[] = [];

  for (const r of routes) {
    const custom = customByRouteId.get(r.id) ?? { actions: [], hasSummary: false, otherCustom: [] };
    const pyCode = buildFastApiRoutePy(r, tablesByName.get(r.tableName), isPostgres, custom);
    write(`app/routes/${r.resource}.py`, pyCode);
    imports.push(`from app.routes.${r.resource} import router as ${r.resource}_router`);
    includes.push(`app.include_router(${r.resource}_router)`);
    if (r.methods.includes('GET') && r.resource !== 'auth') {
      testFuncs.push(`def test_get_${r.resource}():\n    res = client.get("${r.basePath}")\n    assert res.status_code == 200\n`);
    }
  }

  write(
    'app/main.py',
    `from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.db import db
${imports.join('\n')}

app = FastAPI(title="Standalone Production API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

migration_file = Path(__file__).parent / "migrations" / "001_init.sql"
if migration_file.exists():
    db.exec_script(migration_file.read_text(encoding="utf-8"))


@app.get("/health")
def health():
    return {"ok": True}


${includes.join('\n')}
`,
  );

  write(
    'tests/test_api.py',
    `from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["ok"] is True


${testFuncs.join('\n')}
`,
  );

  const reqs = isPostgres
    ? ['fastapi>=0.115.0', 'uvicorn[standard]>=0.32.0', 'python-multipart>=0.0.12', 'psycopg[binary]>=3.2.0', 'pytest>=8.3.0', 'httpx>=0.27.0']
    : ['fastapi>=0.115.0', 'uvicorn[standard]>=0.32.0', 'python-multipart>=0.0.12', 'pytest>=8.3.0', 'httpx>=0.27.0'];
  write('requirements.txt', reqs.join('\n') + '\n');

  write(
    'Dockerfile',
    `FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
`,
  );

  if (isPostgres) {
    write('.env.example', 'DATABASE_URL=postgresql://postgres:postgres@localhost:5432/app\nJWT_SECRET=change-me\n');
    write(
      'docker-compose.yml',
      `services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: app
    ports:
      - "5432:5432"
  api:
    build: .
    environment:
      DATABASE_URL: postgresql://postgres:postgres@db:5432/app
    ports:
      - "8000:8000"
    depends_on:
      - db
`,
    );
  }

  write(
    'README.md',
    `# Standalone FastAPI + ${isPostgres ? 'PostgreSQL' : 'SQLite'} Backend

Ejected cleanly from \`on404\`. Zero compiler or AI code remains.

\`\`\`bash
pip install -r requirements.txt
pytest
uvicorn app.main:app --reload
\`\`\`
`,
  );
}

export function ejectProject(opts: EjectOptions): EjectResult {
  const target: EjectTarget = opts.target ?? 'hono-sqlite';
  if (!VALID_EJECT_TARGETS.includes(target)) {
    throw new Error(
      `Unsupported eject target "${target}". Valid targets: ${VALID_EJECT_TARGETS.join(', ')}`,
    );
  }

  const dataDir = path.resolve(opts.dataDir);
  const outDir = path.resolve(opts.outDir);
  const manifestPath = path.join(dataDir, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No on404 manifest found at ${manifestPath}. Compile at least one route first.`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    routes?: CompiledRouteRecord[];
  };
  const routes = manifest.routes ?? [];
  if (routes.length === 0) {
    throw new Error('No compiled routes found to eject.');
  }

  const filesWritten: string[] = [];
  const write = (relPath: string, content: string): void => {
    const abs = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
    filesWritten.push(relPath);
  };

  // Extract full schema DDL + column metadata from dev.db
  const dbFile = path.join(dataDir, 'dev.db');
  let schemaSql = '';
  const tablesByName = new Map<string, TableSummary>();
  if (fs.existsSync(dbFile)) {
    const devDb = new On404Database(dbFile);
    try {
      schemaSql = devDb.getSchemaSummary();
      for (const t of devDb.listTables()) tablesByName.set(t.name, t);
    } finally {
      devDb.close();
    }
  } else {
    schemaSql = routes.map((r) => r.migrationSql).filter(Boolean).join('\n\n');
  }

  const warnings: string[] = [];
  const customByRouteId = new Map<string, DetectedSubRoutes>();
  for (const r of routes) {
    const srcFile = fs.existsSync(r.filePath)
      ? r.filePath
      : path.join(dataDir, 'routes', r.fileName);
    const code = fs.existsSync(srcFile) ? fs.readFileSync(srcFile, 'utf8') : '';
    const detected = detectCustomSubRoutes(code);
    customByRouteId.set(r.id, detected);
    if (target !== 'hono-sqlite' && detected.otherCustom.length > 0) {
      warnings.push(
        `Route "${r.basePath}" has custom sub-route(s) (${detected.otherCustom.join(', ')}) — review generated ${target} route file.`,
      );
    }
  }

  // FastAPI targets (Python + SQLite or PostgreSQL)
  if (target === 'fastapi-sqlite' || target === 'fastapi-postgres') {
    writeFastApiProject(
      write,
      routes,
      tablesByName,
      customByRouteId,
      schemaSql,
      target === 'fastapi-postgres',
    );
    return { outDir, target, routeCount: routes.length, filesWritten, warnings };
  }

  // Shared standalone helpers for Hono targets
  const authSrc = readPackageSrc('auth.ts');
  const realtimeSrc = readPackageSrc('realtime.ts');
  write('src/auth.ts', authSrc);
  write('src/realtime.ts', realtimeSrc);

  if (target === 'hono-postgres') {
    const pgSchema = sqliteDdlToPostgres(schemaSql);
    write('src/migrations/001_init.sql', pgSchema.trim() + '\n');
    write('src/db.ts', STANDALONE_PG_DB_TS);
    write(
      'src/storage.ts',
      `import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredObject {
  id: string;
  bucket: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  etag: string;
  createdAt: string;
}

export class LocalObjectStorage {
  private readonly dir: string;
  private readonly meta = new Map<string, StoredObject>();

  constructor(dir = './data/storage') {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  put(input: { data: Uint8Array; filename: string; contentType?: string; bucket?: string }): StoredObject {
    const id = 'obj_' + crypto.randomBytes(10).toString('hex');
    const sha256 = crypto.createHash('sha256').update(input.data).digest('hex');
    const obj: StoredObject = {
      id,
      bucket: input.bucket || 'default',
      filename: path.basename(input.filename || 'upload.bin'),
      contentType: input.contentType || 'application/octet-stream',
      sizeBytes: input.data.byteLength,
      sha256,
      etag: '"' + sha256.slice(0, 24) + '"',
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(this.dir, id), input.data);
    this.meta.set(id, obj);
    return obj;
  }

  get(id: string): { meta: StoredObject; data: Uint8Array } | undefined {
    const meta = this.meta.get(id);
    if (!meta) return undefined;
    const p = path.join(this.dir, id);
    if (!fs.existsSync(p)) return undefined;
    return { meta, data: new Uint8Array(fs.readFileSync(p)) };
  }

  list(bucket?: string): StoredObject[] {
    return Array.from(this.meta.values()).filter((m) => !bucket || m.bucket === bucket);
  }

  delete(id: string): boolean {
    const ok = this.meta.delete(id);
    const p = path.join(this.dir, id);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return ok;
  }
}
`,
    );
    write(
      'src/runtime.ts',
      `import type { AuthHelper } from './auth.ts';
import type { PostgresDatabase } from './db.ts';
import type { RealtimeHub } from './realtime.ts';
import type { LocalObjectStorage } from './storage.ts';

export interface PgRouteContext {
  db: PostgresDatabase;
  auth: AuthHelper;
  realtime: RealtimeHub;
  storage: LocalObjectStorage;
}
`,
    );

    const imports: string[] = [];
    const mounts: string[] = [];
    for (const r of routes) {
      const custom = customByRouteId.get(r.id) ?? { actions: [], hasSummary: false, otherCustom: [] };
      write(`src/routes/${r.fileName}`, buildPostgresRouteTs(r, tablesByName.get(r.tableName), custom));
      imports.push(`import { register as register_${r.resource} } from './routes/${r.fileName}';`);
      mounts.push(`  const ${r.resource}App = new Hono();\n  register_${r.resource}(${r.resource}App, ctx);\n  app.route('${r.basePath}', ${r.resource}App);`);
    }

    write(
      'src/index.ts',
      `import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { AuthHelper } from './auth.ts';
import { PostgresDatabase } from './db.ts';
import { RealtimeHub } from './realtime.ts';
import { LocalObjectStorage } from './storage.ts';
${imports.join('\n')}

export async function createApp(connectionString?: string): Promise<{ app: Hono; db: PostgresDatabase }> {
  const db = new PostgresDatabase(connectionString);
  const initSql = fs.readFileSync(new URL('./migrations/001_init.sql', import.meta.url), 'utf8');
  if (initSql.trim()) await db.exec(initSql);

  const ctx = {
    db,
    auth: new AuthHelper(process.env.JWT_SECRET),
    realtime: new RealtimeHub(),
    storage: new LocalObjectStorage(),
  };

  const app = new Hono();
  app.use('*', cors());
  app.get('/health', (c) => c.json({ ok: true, database: 'postgres' }));

${mounts.join('\n\n')}

  return { app, db };
}

const isMain = process.argv[1] ? import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href : false;
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  createApp().then(({ app }) => {
    serve({ fetch: app.fetch, port }, () => {
      console.log(\`Postgres Hono server listening on http://localhost:\${port}\`);
    });
  });
}
`,
    );

    write(
      'package.json',
      JSON.stringify(
        {
          name: 'ejected-hono-postgres',
          version: '1.0.0',
          private: true,
          type: 'module',
          scripts: { start: 'node src/index.ts' },
          dependencies: {
            '@hono/node-server': '^1.14.4',
            hono: '^4.7.10',
            pg: '^8.13.3',
          },
        },
        null,
        2,
      ) + '\n',
    );
    write('.env.example', 'DATABASE_URL=postgres://postgres:postgres@localhost:5432/app\nJWT_SECRET=change-me\n');
    write(
      'docker-compose.yml',
      `services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: app
    ports:
      - "5432:5432"
  api:
    build: .
    environment:
      DATABASE_URL: postgres://postgres:postgres@db:5432/app
    ports:
      - "3000:3000"
    depends_on:
      - db
`,
    );
    write(
      'Dockerfile',
      `FROM node:24-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
EXPOSE 3000
CMD ["node", "src/index.ts"]
`,
    );
    write(
      'README.md',
      `# Standalone Hono + PostgreSQL Backend

Ejected cleanly from \`on404\`. Zero compiler or AI code remains.

\`\`\`bash
docker compose up --build
\`\`\`
`,
    );
    return { outDir, target, routeCount: routes.length, filesWritten, warnings };
  }

  // Default target: hono-sqlite
  const storageSrc = readPackageSrc('storage.ts').replace(
    "import type { On404Database } from './db.ts';",
    "import type { AppDatabase as On404Database } from './db.ts';",
  );
  write('src/db.ts', STANDALONE_SQLITE_DB_TS);
  write('src/storage.ts', storageSrc);
  write('src/runtime.ts', RUNTIME_STUB_TS);
  write('src/migrations/001_init.sql', schemaSql.trim() + '\n');

  const imports: string[] = [];
  const mounts: string[] = [];
  const testCases: string[] = [];

  for (const r of routes) {
    const srcFile = fs.existsSync(r.filePath)
      ? r.filePath
      : path.join(dataDir, 'routes', r.fileName);
    const code = fs.readFileSync(srcFile, 'utf8');
    write(`src/routes/${r.fileName}`, code);

    const fnName = `register_${r.resource}`;
    imports.push(`import { register as ${fnName} } from './routes/${r.fileName}';`);
    mounts.push(`  const ${r.resource}App = new Hono();\n  ${fnName}(${r.resource}App, ctx);\n  app.route('${r.basePath}', ${r.resource}App);`);

    if (r.methods.includes('GET') && r.resource !== 'auth') {
      testCases.push(`  test('GET ${r.basePath} returns 200', async () => {
    const res = await app.fetch(new Request('http://test.local${r.basePath}'));
    assert.equal(res.status, 200);
  });`);
    }
  }

  const indexTs = `import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { AuthHelper } from './auth.ts';
import { AppDatabase } from './db.ts';
import { RealtimeHub } from './realtime.ts';
import { LocalObjectStorage } from './storage.ts';
${imports.join('\n')}

export function createApp(dbPath = process.env.DATABASE_URL || './data/app.db'): { app: Hono; db: AppDatabase } {
  const db = new AppDatabase(dbPath);
  const initSql = fs.readFileSync(new URL('./migrations/001_init.sql', import.meta.url), 'utf8');
  if (initSql.trim()) db.exec(initSql);

  const auth = new AuthHelper(process.env.JWT_SECRET);
  const realtime = new RealtimeHub();
  const storageRoot = dbPath === ':memory:' ? ':memory:' : './data/storage';
  const storage = new LocalObjectStorage(storageRoot, db);
  const ctx = { db, auth, realtime, storage };

  const app = new Hono();
  app.use('*', cors());
  app.get('/health', (c) => c.json({ ok: true }));

${mounts.join('\n\n')}

  return { app, db };
}

const isMain = process.argv[1] ? import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href : false;
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const { app } = createApp();
  serve({ fetch: app.fetch, port }, () => {
    console.log(\`Server listening on http://localhost:\${port}\`);
  });
}
`;
  write('src/index.ts', indexTs);

  const testTs = `import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.ts';

describe('ejected production routes', () => {
  const { app, db } = createApp(':memory:');
  after(() => db.close());

  test('GET /health returns ok', async () => {
    const res = await app.fetch(new Request('http://test.local/health'));
    assert.equal(res.status, 200);
  });

${testCases.join('\n\n')}
});
`;
  write('test/routes.test.ts', testTs);

  write(
    'package.json',
    JSON.stringify(
      {
        name: 'ejected-backend',
        version: '1.0.0',
        private: true,
        type: 'module',
        scripts: {
          start: 'node src/index.ts',
          test: 'node --test test/*.test.ts',
        },
        dependencies: {
          '@hono/node-server': '^1.14.4',
          hono: '^4.7.10',
        },
      },
      null,
      2,
    ) + '\n',
  );

  write(
    'Dockerfile',
    `FROM node:24-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
EXPOSE 3000
CMD ["node", "src/index.ts"]
`,
  );

  write(
    'README.md',
    `# Standalone Hono + SQLite Backend

Ejected cleanly from \`on404\`. Zero AI compiler code or runtime dependency remains.

\`\`\`bash
npm install
npm test
npm start
\`\`\`
`,
  );

  return { outDir, target, routeCount: routes.length, filesWritten, warnings };
}
