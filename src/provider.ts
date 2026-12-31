import { sanitizeIdentifier } from './pattern.ts';
import type {
  CodeSynthesizer,
  CompileArtifact,
  InferredField,
  LlmProviderInfo,
  ProviderKind,
  SqlColumnType,
  SynthesisInput,
} from './types.ts';

const STORAGE_RESOURCES = new Set([
  'uploads', 'upload', 'files', 'file', 'media', 'attachments', 'avatars', 'blobs', 'objects',
]);

const STREAM_RESOURCES = new Set([
  'events', 'stream', 'streams', 'live', 'sse', 'notifications', 'activity',
]);

function inferFieldFromValue(name: string, value: unknown): InferredField {
  if (typeof value === 'boolean') {
    return { name, tsType: 'boolean', sqlType: 'BOOLEAN' };
  }
  if (typeof value === 'number') {
    return {
      name,
      tsType: 'number',
      sqlType: Number.isInteger(value) ? 'INTEGER' : 'REAL',
    };
  }
  return { name, tsType: 'string', sqlType: 'TEXT' };
}

function sqlTypeToColumnDef(sqlType: SqlColumnType): string {
  if (sqlType === 'BOOLEAN') return 'INTEGER';
  return sqlType;
}

function sampleValueForField(field: InferredField, index: number, resource: string): unknown {
  const n = field.name.toLowerCase();
  const companies = [
    'Acme Corp', 'Linear Labs', 'Vercel Inc', 'Stripe Studio',
    'Northstar AI', 'Orbit Systems', 'Kestrel Cloud', 'Lumen Design',
  ];
  const people = [
    'Maya Lin', 'Liam Patel', 'Sofia Chen', 'Noah Brooks',
    'Aria Kim', 'Ethan Park', 'Zoe Morales', 'Lucas Weber',
  ];
  const statuses = ['paid', 'pending', 'overdue', 'draft'];
  const priorities = ['high', 'medium', 'low'];

  if (field.sqlType === 'BOOLEAN' || n.startsWith('is') || n === 'completed' || n === 'active' || n === 'paid') {
    return index % 2 === 0 ? 1 : 0;
  }
  if (n.includes('email')) {
    const slug = people[index % people.length].toLowerCase().replace(/\s+/g, '.');
    return `${slug}@example.com`;
  }
  if (n.includes('client') || n.includes('company') || n.includes('customer') || n.includes('vendor')) {
    return companies[index % companies.length];
  }
  if (n === 'name' || n === 'author' || n === 'owner' || n === 'assignee') {
    return people[index % people.length];
  }
  if (n.includes('status') || n.includes('state')) {
    return statuses[index % statuses.length];
  }
  if (n.includes('priority')) {
    return priorities[index % priorities.length];
  }
  if (n.includes('currency')) return 'USD';
  if (n.includes('cents')) return (index + 1) * 45000;
  if (n.includes('amount') || n.includes('total') || n.includes('price') || n.includes('cost')) {
    return Number(((index + 1) * 320.5).toFixed(2));
  }
  if (n.includes('count') || n.includes('qty') || n.includes('quantity') || n.includes('points') || n.includes('age')) {
    return (index + 1) * 3;
  }
  if (n.includes('due') || n.includes('date')) {
    const day = String(((index * 3) % 27) + 1).padStart(2, '0');
    return `2027-01-${day}`;
  }
  if (n.includes('created') || n.includes('updated')) {
    return `2026-12-${String(10 + (index % 18)).padStart(2, '0')}T10:00:00Z`;
  }
  if (n.includes('number') || n === 'code' || n === 'sku') {
    return `${resource.slice(0, 3).toUpperCase()}-${1001 + index}`;
  }
  if (n.includes('title') || n.includes('subject')) {
    return `${resource.replace(/s$/, '')} #${index + 1} — Q1 deliverable`;
  }
  if (n.includes('desc') || n.includes('note') || n.includes('summary') || n.includes('body')) {
    return `Sample ${resource} details generated locally by on404 (#${index + 1})`;
  }
  if (field.sqlType === 'INTEGER') return (index + 1) * 10;
  if (field.sqlType === 'REAL') return Number(((index + 1) * 12.5).toFixed(2));
  return `${field.name}_${index + 1}`;
}

function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function extractExistingTableColumns(schemaSql: string, tableName: string): InferredField[] {
  const fields: InferredField[] = [];
  const tableRe = new RegExp(
    `CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?["\`\\[]?${tableName}["\`\\]]?\\s*\\(([\\s\\S]*?)\\);`,
    'i',
  );
  const m = tableRe.exec(schemaSql);
  if (!m) return fields;
  for (const rawLine of m[1].split(',')) {
    const line = rawLine.trim();
    if (!line || /^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)\b/i.test(line)) continue;
    const cm = /^["`\[]?([a-zA-Z_][a-zA-Z0-9_]*)["`\]]?\s+(INTEGER|REAL|TEXT|BLOB|NUMERIC)/i.exec(line);
    if (!cm) continue;
    const [, name, rawType] = cm;
    if (name === 'id' || name === 'created_at') continue;
    const upper = rawType.toUpperCase();
    const sqlType: SqlColumnType =
      upper === 'REAL' ? 'REAL' : upper === 'INTEGER' ? 'INTEGER' : 'TEXT';
    fields.push({ name, tsType: sqlType === 'TEXT' ? 'string' : 'number', sqlType });
  }
  return fields;
}

function extractMissingColumnFromError(errorContext?: string): string | undefined {
  if (!errorContext) return undefined;
  const m = /no such column:\s*([a-zA-Z0-9_]+)/i.exec(errorContext)
    ?? /table\s+\w+\s+has\s+no\s+column\s+named\s+([a-zA-Z0-9_]+)/i.exec(errorContext);
  return m?.[1];
}

function buildAuthArtifact(basePath: string): CompileArtifact {
  const migrationSql = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`.trim();

  const routeCode = `import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';

export function register(app: Hono, ctx: RouteContext): void {
  app.post('/signup', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
      name?: string;
    };
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const name = String(body.name ?? email.split('@')[0] ?? 'User').trim();
    if (!email || password.length < 4) {
      return c.json({ error: 'Valid email and password (min 4 chars) required' }, 400);
    }
    const existing = ctx.db.get<{ id: number }>('SELECT id FROM users WHERE email = ?', [email]);
    if (existing) {
      return c.json({ error: 'Email already registered' }, 409);
    }
    const hash = ctx.auth.hashPassword(password);
    const res = ctx.db.run(
      'INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)',
      [email, name, hash],
    );
    const user = { id: Number(res.lastInsertRowid), email, name };
    const token = ctx.auth.signToken(user);
    c.header('Set-Cookie', \`on404_token=\${token}; Path=/; HttpOnly; SameSite=Lax\`);
    return c.json({ user, token }, 201);
  });

  app.post('/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
    };
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const row = ctx.db.get<{ id: number; email: string; name: string; password_hash: string }>(
      'SELECT id, email, name, password_hash FROM users WHERE email = ?',
      [email],
    );
    if (!row || !ctx.auth.verifyPassword(password, row.password_hash)) {
      return c.json({ error: 'Invalid credentials' }, 401);
    }
    const user = { id: row.id, email: row.email, name: row.name };
    const token = ctx.auth.signToken(user);
    c.header('Set-Cookie', \`on404_token=\${token}; Path=/; HttpOnly; SameSite=Lax\`);
    return c.json({ user, token });
  });

  app.get('/me', (c) => {
    const user = ctx.auth.extractUserFromHeaders(c.req.raw.headers);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ user });
  });

  app.post('/logout', (c) => {
    c.header('Set-Cookie', 'on404_token=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax');
    return c.json({ ok: true });
  });
}
`;

  return {
    resource: 'auth',
    basePath,
    tableName: 'users',
    methods: ['GET', 'POST'],
    description: 'Zero-config JWT + HttpOnly cookie authentication (signup, login, me, logout)',
    migrationSql,
    routeCode,
  };
}

function buildStorageArtifact(basePath: string, resource: string): CompileArtifact {
  const bucket = sanitizeIdentifier(resource);
  const routeCode = `import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';

const DEFAULT_BUCKET = '${bucket}';
const BASE_PATH = '${basePath}';

export function register(app: Hono, ctx: RouteContext): void {
  // List stored objects in this bucket (or ?bucket=...)
  app.get('/', (c) => {
    const bucket = c.req.query('bucket') || DEFAULT_BUCKET;
    const objects = ctx.storage.list(bucket).map((obj) => ({
      ...obj,
      url: \`\${BASE_PATH}/\${obj.id}\`,
    }));
    return c.json(objects);
  });

  // Live SSE stream for upload events
  app.get('/stream', (c) => {
    return ctx.realtime.createSseResponse(DEFAULT_BUCKET, c.req.raw.signal);
  });

  // Upload multipart/form-data file or raw binary body
  app.post('/', async (c) => {
    const ct = (c.req.header('content-type') || '').toLowerCase();
    const bucket = c.req.query('bucket') || DEFAULT_BUCKET;

    if (ct.includes('multipart/form-data')) {
      const form = await c.req.formData();
      let uploadedFile: File | null = null;
      for (const [, value] of form.entries()) {
        if (typeof value !== 'string') {
          uploadedFile = value as File;
          break;
        }
      }
      if (!uploadedFile) {
        return c.json({ error: 'No file field found in multipart/form-data payload' }, 400);
      }
      const bytes = new Uint8Array(await uploadedFile.arrayBuffer());
      const stored = ctx.storage.put({
        data: bytes,
        filename: uploadedFile.name || 'upload.bin',
        contentType: uploadedFile.type || 'application/octet-stream',
        bucket,
      });
      const result = { ...stored, url: \`\${BASE_PATH}/\${stored.id}\` };
      ctx.realtime.publish(DEFAULT_BUCKET, 'uploaded', result);
      return c.json(result, 201);
    }

    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0) {
      return c.json({ error: 'Request body is empty; send multipart/form-data or raw file bytes' }, 400);
    }
    const filename = c.req.header('x-filename') || 'upload.bin';
    const stored = ctx.storage.put({
      data: bytes,
      filename,
      contentType: ct || 'application/octet-stream',
      bucket,
    });
    const result = { ...stored, url: \`\${BASE_PATH}/\${stored.id}\` };
    ctx.realtime.publish(DEFAULT_BUCKET, 'uploaded', result);
    return c.json(result, 201);
  });

  // Download object by id (S3-style ETag + Content-Type)
  app.get('/:id', (c) => {
    const found = ctx.storage.get(c.req.param('id'));
    if (!found) return c.json({ error: 'Object not found' }, 404);
    const body = found.data.buffer.slice(
      found.data.byteOffset,
      found.data.byteOffset + found.data.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': found.meta.contentType,
        'content-length': String(found.meta.sizeBytes),
        etag: found.meta.etag,
        'content-disposition': \`inline; filename="\${found.meta.filename}"\`,
      },
    });
  });

  // Delete object by id
  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const deleted = ctx.storage.delete(id);
    if (!deleted) return c.json({ error: 'Object not found' }, 404);
    ctx.realtime.publish(DEFAULT_BUCKET, 'deleted', { id });
    return c.json({ deleted: true, id });
  });
}
`;

  return {
    resource: bucket,
    basePath,
    tableName: '_on404_objects',
    methods: ['GET', 'POST', 'DELETE'],
    description: `Multipart file upload & local S3-compatible object storage for ${basePath}`,
    migrationSql: '',
    routeCode,
  };
}

function buildRealtimeArtifact(basePath: string, resource: string): CompileArtifact {
  const tableName = sanitizeIdentifier(resource);
  const migrationSql = `
CREATE TABLE IF NOT EXISTS "${tableName}" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL DEFAULT 'message',
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`.trim();

  const routeCode = `import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';

const CHANNEL = '${tableName}';

export function register(app: Hono, ctx: RouteContext): void {
  // Real-time SSE subscription stream
  app.get('/stream', (c) => {
    return ctx.realtime.createSseResponse(CHANNEL, c.req.raw.signal);
  });

  app.get('/', (c) => {
    const accept = (c.req.header('accept') || '').toLowerCase();
    if (accept.includes('text/event-stream')) {
      return ctx.realtime.createSseResponse(CHANNEL, c.req.raw.signal);
    }
    const rows = ctx.db.query<{ id: number; event: string; payload: string; created_at: string }>(
      'SELECT id, event, payload, created_at FROM "${tableName}" ORDER BY id DESC LIMIT 100',
    );
    return c.json(
      rows.map((r) => ({
        id: r.id,
        event: r.event,
        data: (() => { try { return JSON.parse(r.payload); } catch { return r.payload; } })(),
        createdAt: r.created_at,
      })),
    );
  });

  const handlePublish = async (c: Parameters<Parameters<Hono['post']>[1]>[0]) => {
    const body = (await c.req.json().catch(() => ({}))) as { event?: string; data?: unknown };
    const event = String(body.event || 'message');
    const data = body.data !== undefined ? body.data : body;
    const res = ctx.db.run(
      'INSERT INTO "${tableName}" (event, payload) VALUES (?, ?)',
      [event, JSON.stringify(data)],
    );
    const id = Number(res.lastInsertRowid);
    ctx.realtime.publish(CHANNEL, event, { id, ...((typeof data === 'object' && data !== null) ? data : { value: data }) });
    return c.json({ id, channel: CHANNEL, event, data }, 201);
  };

  app.post('/', handlePublish);
  app.post('/publish', handlePublish);
}
`;

  return {
    resource: tableName,
    basePath,
    tableName,
    methods: ['GET', 'POST'],
    description: `Real-time Server-Sent Events (SSE) pub/sub stream + history for ${basePath}`,
    migrationSql,
    routeCode,
  };
}

/**
 * Built-in zero-API-key deterministic synthesizer.
 * Uses Frontend X-Ray types + incoming request payloads to compile clean, idiomatic
 * Hono + SQLite REST, SSE, Auth, and Multipart Storage routes in milliseconds.
 */
export class HeuristicSynthesizer implements CodeSynthesizer {
  readonly info: LlmProviderInfo = {
    kind: 'heuristic',
    name: 'Built-in Smart Compiler (Zero-LLM)',
    model: 'frontend-xray-v2',
  };

  async synthesize(input: SynthesisInput): Promise<CompileArtifact> {
    const { normalized, inferredFields, request, errorContext } = input;
    const contentType = (request.headers['content-type'] || '').toLowerCase();
    const accept = (request.headers['accept'] || '').toLowerCase();

    if (normalized.resource === 'auth') {
      return buildAuthArtifact(normalized.basePath);
    }

    if (STORAGE_RESOURCES.has(normalized.resource) || contentType.includes('multipart/form-data')) {
      return buildStorageArtifact(normalized.basePath, normalized.resource);
    }

    if (
      STREAM_RESOURCES.has(normalized.resource) ||
      (accept.includes('text/event-stream') && inferredFields.length === 0)
    ) {
      return buildRealtimeArtifact(normalized.basePath, normalized.resource);
    }

    const tableName = sanitizeIdentifier(normalized.resource);
    const fieldMap = new Map<string, InferredField>();

    // Preserve any columns that already exist on this table in SQLite
    const existingCols = extractExistingTableColumns(input.existingSchemaSql, tableName);
    const existingColNames = new Set(existingCols.map((c) => c.name));
    for (const f of existingCols) {
      fieldMap.set(f.name, f);
    }

    for (const f of inferredFields) {
      if (f.name === 'id') continue;
      fieldMap.set(f.name, f);
    }

    const newlyAddedCols: InferredField[] = [];
    if (request.body && typeof request.body === 'object' && !Array.isArray(request.body)) {
      for (const [k, v] of Object.entries(request.body as Record<string, unknown>)) {
        if (k === 'id' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k)) continue;
        if (!fieldMap.has(k)) {
          const inferred = inferFieldFromValue(k, v);
          fieldMap.set(k, inferred);
          if (existingColNames.size > 0) newlyAddedCols.push(inferred);
        }
      }
    }

    const missingCol = extractMissingColumnFromError(errorContext);
    if (missingCol && missingCol !== 'id' && !fieldMap.has(missingCol)) {
      const inferred: InferredField = { name: missingCol, tsType: 'string', sqlType: 'TEXT' };
      fieldMap.set(missingCol, inferred);
      if (existingColNames.size > 0) newlyAddedCols.push(inferred);
    }

    if (fieldMap.size === 0) {
      fieldMap.set('name', { name: 'name', tsType: 'string', sqlType: 'TEXT' });
      fieldMap.set('status', { name: 'status', tsType: 'string', sqlType: 'TEXT' });
      fieldMap.set('description', { name: 'description', tsType: 'string', sqlType: 'TEXT' });
    }

    const hasCreatedAt = fieldMap.has('createdAt') || fieldMap.has('created_at');
    const fields = Array.from(fieldMap.values());
    const colDefs = [
      'id INTEGER PRIMARY KEY AUTOINCREMENT',
      ...fields.map((f) => `"${f.name}" ${sqlTypeToColumnDef(f.sqlType)}`),
      ...(hasCreatedAt ? [] : ['"created_at" TEXT NOT NULL DEFAULT (datetime(\'now\'))']),
    ];

    const alterStatements: string[] = newlyAddedCols.map(
      (col) => `ALTER TABLE "${tableName}" ADD COLUMN "${col.name}" ${sqlTypeToColumnDef(col.sqlType)};`,
    );

    const migrationSql = [
      `CREATE TABLE IF NOT EXISTS "${tableName}" (\n  ${colDefs.join(',\n  ')}\n);`,
      ...alterStatements,
    ].join('\n');

    const seedColNames = fields.map((f) => `"${f.name}"`).join(', ');
    const seedValuesList: string[] = [];
    for (let i = 0; i < 6; i++) {
      const vals = fields.map((f) => sqlLiteral(sampleValueForField(f, i, tableName)));
      seedValuesList.push(`(${vals.join(', ')})`);
    }
    const seedSql = `INSERT INTO "${tableName}" (${seedColNames})\nSELECT * FROM (VALUES\n  ${seedValuesList.join(',\n  ')}\n)\nWHERE NOT EXISTS (SELECT 1 FROM "${tableName}" LIMIT 1);`;

    const fieldNamesJson = JSON.stringify(fields.map((f) => f.name));
    const boolFieldsJson = JSON.stringify(
      fields.filter((f) => f.sqlType === 'BOOLEAN').map((f) => f.name),
    );
    const searchCols = fields
      .filter((f) => f.sqlType === 'TEXT')
      .slice(0, 4)
      .map((f) => `"${f.name}" LIKE ?`);
    const searchColsJson = JSON.stringify(searchCols);

    const subActionCode = buildSubActionHandlers(tableName, normalized.subAction, fields);

    const routeCode = `import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';

const COLUMNS: readonly string[] = ${fieldNamesJson};
const BOOL_COLUMNS = new Set<string>(${boolFieldsJson});
const SEARCH_CLAUSES: readonly string[] = ${searchColsJson};

function serializeRow(row: Record<string, unknown>): Record<string, unknown> {
  if (BOOL_COLUMNS.size === 0) return row;
  const out: Record<string, unknown> = { ...row };
  for (const col of BOOL_COLUMNS) {
    if (col in out && out[col] !== null && out[col] !== undefined) {
      out[col] = Boolean(out[col]);
    }
  }
  return out;
}

function normalizeInput(body: Record<string, unknown>): { cols: string[]; vals: unknown[] } {
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const col of COLUMNS) {
    if (Object.prototype.hasOwnProperty.call(body, col) && body[col] !== undefined) {
      cols.push(col);
      const raw = body[col];
      vals.push(BOOL_COLUMNS.has(col) ? (raw ? 1 : 0) : raw);
    }
  }
  return { cols, vals };
}

export function register(app: Hono, ctx: RouteContext): void {
  // Real-time SSE stream for live mutations on "${tableName}"
  app.get('/stream', (c) => {
    return ctx.realtime.createSseResponse('${tableName}', c.req.raw.signal);
  });

  // List ${tableName} with optional filtering, search (?q=), and pagination (?limit=&offset=)
  app.get('/', (c) => {
    const query = c.req.query();
    const where: string[] = [];
    const params: unknown[] = [];

    for (const col of COLUMNS) {
      if (query[col] !== undefined && query[col] !== '') {
        where.push(\`"\${col}" = ?\`);
        params.push(BOOL_COLUMNS.has(col) ? (query[col] === 'true' || query[col] === '1' ? 1 : 0) : query[col]);
      }
    }

    if (query.q && SEARCH_CLAUSES.length > 0) {
      const needle = \`%\${query.q}%\`;
      where.push(\`(\${SEARCH_CLAUSES.join(' OR ')})\`);
      for (let i = 0; i < SEARCH_CLAUSES.length; i++) params.push(needle);
    }

    const limit = Math.min(Math.max(Number(query.limit ?? 100) || 100, 1), 500);
    const offset = Math.max(Number(query.offset ?? 0) || 0, 0);
    const whereSql = where.length > 0 ? \`WHERE \${where.join(' AND ')}\` : '';

    const rows = ctx.db.query<Record<string, unknown>>(
      \`SELECT * FROM "${tableName}" \${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?\`,
      [...params, limit, offset],
    );
    return c.json(rows.map(serializeRow));
  });

  // Get single record by id
  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const row = ctx.db.get<Record<string, unknown>>(
      'SELECT * FROM "${tableName}" WHERE id = ?',
      [id],
    );
    if (!row) return c.json({ error: '${tableName} record not found' }, 404);
    return c.json(serializeRow(row));
  });

  // Create record
  app.post('/', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ error: 'JSON object body required' }, 400);
    }

    const unknown = Object.keys(body).filter((k) => k !== 'id' && !COLUMNS.includes(k));
    if (unknown.length > 0) {
      throw new Error(\`table ${tableName} has no column named \${unknown[0]}\`);
    }

    const { cols, vals } = normalizeInput(body);
    if (cols.length === 0) {
      return c.json({ error: \`Provide at least one field: \${COLUMNS.join(', ')}\` }, 400);
    }
    const colSql = cols.map((col) => \`"\${col}"\`).join(', ');
    const placeholders = cols.map(() => '?').join(', ');
    const res = ctx.db.run(
      \`INSERT INTO "${tableName}" (\${colSql}) VALUES (\${placeholders})\`,
      vals,
    );
    const created = ctx.db.get<Record<string, unknown>>(
      'SELECT * FROM "${tableName}" WHERE id = ?',
      [Number(res.lastInsertRowid)],
    );
    const payload = created ? serializeRow(created) : { id: Number(res.lastInsertRowid) };
    ctx.realtime.publish('${tableName}', 'created', payload);
    return c.json(payload, 201);
  });

  // Update record (PATCH or PUT)
  const handleUpdate = async (c: Parameters<Parameters<Hono['patch']>[1]>[0]) => {
    const id = c.req.param('id');
    const existing = ctx.db.get<Record<string, unknown>>(
      'SELECT * FROM "${tableName}" WHERE id = ?',
      [id],
    );
    if (!existing) return c.json({ error: '${tableName} record not found' }, 404);

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ error: 'JSON object body required' }, 400);
    }
    const { cols, vals } = normalizeInput(body);
    if (cols.length === 0) return c.json(serializeRow(existing));

    const setSql = cols.map((col) => \`"\${col}" = ?\`).join(', ');
    ctx.db.run(\`UPDATE "${tableName}" SET \${setSql} WHERE id = ?\`, [...vals, id]);
    const updated = ctx.db.get<Record<string, unknown>>(
      'SELECT * FROM "${tableName}" WHERE id = ?',
      [id],
    );
    const payload = updated ? serializeRow(updated) : { id };
    ctx.realtime.publish('${tableName}', 'updated', payload);
    return c.json(payload);
  };

  app.patch('/:id', handleUpdate);
  app.put('/:id', handleUpdate);

  // Delete record
  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const res = ctx.db.run('DELETE FROM "${tableName}" WHERE id = ?', [id]);
    if (res.changes === 0) return c.json({ error: '${tableName} record not found' }, 404);
    ctx.realtime.publish('${tableName}', 'deleted', { id: Number(id) || id });
    return c.json({ deleted: true, id: Number(id) || id });
  });
${subActionCode}
}
`;

    return {
      resource: tableName,
      basePath: normalized.basePath,
      tableName,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      description: `REST CRUD + live SSE stream for ${normalized.basePath} backed by SQLite table "${tableName}"`,
      migrationSql,
      seedSql,
      routeCode,
    };
  }
}

function buildSubActionHandlers(
  tableName: string,
  subAction: string | undefined,
  fields: InferredField[],
): string {
  if (!subAction) return '';
  const safeAction = sanitizeIdentifier(subAction);
  const statusField = fields.find((f) => f.name.toLowerCase() === 'status');
  const completedField = fields.find((f) => f.name.toLowerCase() === 'completed');

  if (['pay', 'approve', 'archive', 'cancel', 'publish', 'complete'].includes(safeAction)) {
    const targetStatus =
      safeAction === 'pay' ? 'paid' :
      safeAction === 'approve' ? 'approved' :
      safeAction === 'archive' ? 'archived' :
      safeAction === 'cancel' ? 'cancelled' :
      safeAction === 'publish' ? 'published' : 'completed';

    if (statusField) {
      return `
  app.post('/:id/${safeAction}', (c) => {
    const id = c.req.param('id');
    const res = ctx.db.run('UPDATE "${tableName}" SET "${statusField.name}" = ? WHERE id = ?', ['${targetStatus}', id]);
    if (res.changes === 0) return c.json({ error: '${tableName} record not found' }, 404);
    const updated = ctx.db.get<Record<string, unknown>>('SELECT * FROM "${tableName}" WHERE id = ?', [id]);
    const payload = updated ? serializeRow(updated) : { id, status: '${targetStatus}' };
    ctx.realtime.publish('${tableName}', 'updated', payload);
    return c.json(payload);
  });`;
    }
    if (completedField) {
      return `
  app.post('/:id/${safeAction}', (c) => {
    const id = c.req.param('id');
    const res = ctx.db.run('UPDATE "${tableName}" SET "${completedField.name}" = 1 WHERE id = ?', [id]);
    if (res.changes === 0) return c.json({ error: '${tableName} record not found' }, 404);
    const updated = ctx.db.get<Record<string, unknown>>('SELECT * FROM "${tableName}" WHERE id = ?', [id]);
    const payload = updated ? serializeRow(updated) : { id, completed: true };
    ctx.realtime.publish('${tableName}', 'updated', payload);
    return c.json(payload);
  });`;
    }
  }
  return '';
}

function buildLlmPrompt(input: SynthesisInput): string {
  const safeHeaders = { ...input.request.headers };
  delete safeHeaders.authorization;
  delete safeHeaders.cookie;

  const hintsText = input.frontendHints.length > 0
    ? input.frontendHints
        .slice(0, 6)
        .map(
          (h) =>
            `File: ${h.sourceFile}:${h.line} (${h.methods.join(', ')} ${h.pattern})\nType: ${h.responseTypeName ?? 'unknown'}\nFields: ${h.fields.map((f) => `${f.name}:${f.tsType}`).join(', ')}\n\`\`\`ts\n${h.snippet}\n\`\`\``,
        )
        .join('\n\n')
    : 'No frontend source hints found.';

  return [
    'You are the on404 JIT backend compiler. Generate a clean, production-quality Hono + SQLite TypeScript route module.',
    'Return ONLY a valid JSON object (no prose outside JSON) with these exact keys:',
    '{',
    '  "resource": string,',
    '  "basePath": string,',
    '  "tableName": string,',
    '  "methods": string[],',
    '  "description": string,',
    '  "migrationSql": string, // CREATE TABLE IF NOT EXISTS ... (or ALTER TABLE ...)',
    '  "seedSql": string,      // optional INSERT ... WHERE NOT EXISTS (SELECT 1 FROM table LIMIT 1)',
    '  "routeCode": string     // TypeScript ESM module',
    '}',
    '',
    'STRICT RULES for routeCode:',
    '1. Only import types from "hono" and "../runtime.ts" (NO fs, child_process, eval, process.env, or external packages).',
    '2. Must export `export function register(app: Hono, ctx: RouteContext): void` where routes are relative to basePath (e.g., "/", "/stream", "/:id").',
    '3. Available context helpers:',
    '   - `ctx.db.query(sql, params)`, `ctx.db.get(sql, params)`, `ctx.db.run(sql, params)`',
    '   - `ctx.auth.hashPassword`, `ctx.auth.verifyPassword`, `ctx.auth.signToken`, `ctx.auth.extractUserFromHeaders`',
    '   - `ctx.realtime.publish(channel, event, data)`, `ctx.realtime.createSseResponse(channel, c.req.raw.signal)`',
    '   - `ctx.storage.put({ data, filename, contentType, bucket })`, `ctx.storage.get(id)`, `ctx.storage.list(bucket)`, `ctx.storage.delete(id)`',
    '4. Return HTTP 404 when a specific :id does not exist; 201 on POST creation.',
    '5. Use erasable TypeScript syntax only (no TS enums or parameter properties).',
    '',
    `Incoming Request: ${input.request.method} ${input.request.path}`,
    `Normalized Route: basePath=${input.normalized.basePath}, normalizedPath=${input.normalized.normalizedPath}, resource=${input.normalized.resource}`,
    `Query Params: ${JSON.stringify(input.request.query)}`,
    `Request Body: ${JSON.stringify(input.request.body)}`,
    `Headers: ${JSON.stringify(safeHeaders)}`,
    '',
    'Frontend X-Ray Hints:',
    hintsText,
    '',
    'Existing SQLite Schema:',
    input.existingSchemaSql || '(empty database)',
    ...(input.existingRouteCode ? ['', 'Existing Route Code:', input.existingRouteCode] : []),
    ...(input.refineInstruction ? ['', `User Refine Instruction: ${input.refineInstruction}`] : []),
    ...(input.errorContext ? ['', `Previous Error to Fix:\n${input.errorContext}`] : []),
  ].join('\n');
}

export function parseArtifactJson(
  rawText: string,
  fallbackBasePath: string,
  fallbackResource: string,
): CompileArtifact {
  let text = rawText.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }

  const parsed = JSON.parse(text) as Partial<CompileArtifact>;
  if (!parsed.routeCode || typeof parsed.routeCode !== 'string') {
    throw new Error('LLM response missing string field "routeCode"');
  }
  return {
    resource: sanitizeIdentifier(parsed.resource || fallbackResource),
    basePath: parsed.basePath || fallbackBasePath,
    tableName: sanitizeIdentifier(parsed.tableName || parsed.resource || fallbackResource),
    methods: Array.isArray(parsed.methods) && parsed.methods.length > 0
      ? parsed.methods.map((m) => String(m).toUpperCase())
      : ['GET', 'POST', 'PATCH', 'DELETE'],
    description: parsed.description || `Compiled route for ${fallbackBasePath}`,
    migrationSql: parsed.migrationSql || '',
    seedSql: parsed.seedSql || '',
    routeCode: parsed.routeCode,
  };
}

export class LlmSynthesizer implements CodeSynthesizer {
  readonly info: LlmProviderInfo;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(info: LlmProviderInfo, apiKey?: string, fetchImpl: typeof fetch = globalThis.fetch) {
    this.info = info;
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  async synthesize(input: SynthesisInput): Promise<CompileArtifact> {
    const prompt = buildLlmPrompt(input);
    let content: string;

    if (this.info.kind === 'anthropic') {
      const base = (this.info.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '');
      const res = await this.fetchImpl(`${base}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey ?? '',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.info.model,
          max_tokens: 4096,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);
      const json = (await res.json()) as { content?: Array<{ text?: string }> };
      content = json.content?.map((c) => c.text ?? '').join('') ?? '';
    } else if (this.info.kind === 'gemini') {
      const base = (this.info.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
      const url = `${base}/v1beta/models/${encodeURIComponent(this.info.model)}:generateContent?key=${encodeURIComponent(this.apiKey ?? '')}`;
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${await res.text()}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      content = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    } else {
      const base = (this.info.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
      const res = await this.fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: this.info.model,
          temperature: 0.1,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`${this.info.name} API error ${res.status}: ${await res.text()}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      content = json.choices?.[0]?.message?.content ?? '';
    }

    return parseArtifactJson(content, input.normalized.basePath, input.normalized.resource);
  }
}

async function probeJson(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = 350,
): Promise<unknown | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pickBestLocalModel(models: string[]): string | undefined {
  if (models.length === 0) return undefined;
  const preferred = ['qwen3-coder', 'qwen2.5-coder', 'qwen', 'deepseek', 'coder', 'codestral', 'llama', 'gemma'];
  for (const needle of preferred) {
    const hit = models.find((m) => m.toLowerCase().includes(needle));
    if (hit) return hit;
  }
  return models[0];
}

export interface DetectSynthesizerOptions {
  provider?: ProviderKind;
  model?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  localEndpoints?: {
    omlx?: string;
    ollama?: string;
    lmstudio?: string;
    llamacpp?: string;
  };
}

export async function detectSynthesizer(opts?: DetectSynthesizerOptions): Promise<CodeSynthesizer> {
  const forced = opts?.provider;
  const env = opts?.env ?? process.env;
  const fetchImpl = opts?.fetchImpl ?? globalThis.fetch;

  if (forced === 'heuristic') {
    return new HeuristicSynthesizer();
  }

  if (forced === 'anthropic' || (!forced && env.ANTHROPIC_API_KEY)) {
    return new LlmSynthesizer(
      {
        kind: 'anthropic',
        name: 'Anthropic Claude',
        model: opts?.model || env.ON404_MODEL || 'claude-sonnet-4-20250514',
        baseUrl: env.ANTHROPIC_BASE_URL,
      },
      env.ANTHROPIC_API_KEY,
      fetchImpl,
    );
  }

  if (forced === 'openai' || (!forced && env.OPENAI_API_KEY)) {
    return new LlmSynthesizer(
      {
        kind: 'openai',
        name: 'OpenAI',
        model: opts?.model || env.ON404_MODEL || 'gpt-4.1-mini',
        baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      },
      env.OPENAI_API_KEY,
      fetchImpl,
    );
  }

  if (forced === 'gemini' || (!forced && env.GEMINI_API_KEY)) {
    return new LlmSynthesizer(
      {
        kind: 'gemini',
        name: 'Google Gemini',
        model: opts?.model || env.ON404_MODEL || 'gemini-2.5-flash',
        baseUrl: env.GEMINI_BASE_URL,
      },
      env.GEMINI_API_KEY,
      fetchImpl,
    );
  }

  if (forced === 'openrouter' || (!forced && env.OPENROUTER_API_KEY)) {
    return new LlmSynthesizer(
      {
        kind: 'openrouter',
        name: 'OpenRouter',
        model: opts?.model || env.ON404_MODEL || 'anthropic/claude-sonnet-4',
        baseUrl: 'https://openrouter.ai/api/v1',
      },
      env.OPENROUTER_API_KEY,
      fetchImpl,
    );
  }

  const omlxBase = (opts?.localEndpoints?.omlx ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
  if (!forced || forced === 'omlx') {
    const omlx = (await probeJson(`${omlxBase}/v1/models`, fetchImpl)) as {
      data?: Array<{ id: string }>;
    } | null;
    const model = opts?.model || pickBestLocalModel(omlx?.data?.map((d) => d.id) ?? []);
    if (model || forced === 'omlx') {
      return new LlmSynthesizer(
        {
          kind: 'omlx',
          name: 'oMLX (Local Apple Silicon)',
          model: model || 'default',
          baseUrl: `${omlxBase}/v1`,
        },
        undefined,
        fetchImpl,
      );
    }
  }

  const ollamaBase = (opts?.localEndpoints?.ollama ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  if (!forced || forced === 'ollama') {
    const ollama = (await probeJson(`${ollamaBase}/api/tags`, fetchImpl)) as {
      models?: Array<{ name: string }>;
    } | null;
    const model = opts?.model || pickBestLocalModel(ollama?.models?.map((m) => m.name) ?? []);
    if (model || forced === 'ollama') {
      return new LlmSynthesizer(
        {
          kind: 'ollama',
          name: 'Ollama (Local)',
          model: model || 'qwen2.5-coder:7b',
          baseUrl: `${ollamaBase}/v1`,
        },
        undefined,
        fetchImpl,
      );
    }
  }

  const lmsBase = (opts?.localEndpoints?.lmstudio ?? 'http://127.0.0.1:1234').replace(/\/+$/, '');
  if (!forced || forced === 'lmstudio') {
    const lms = (await probeJson(`${lmsBase}/v1/models`, fetchImpl)) as {
      data?: Array<{ id: string }>;
    } | null;
    const model = opts?.model || pickBestLocalModel(lms?.data?.map((d) => d.id) ?? []);
    if (model || forced === 'lmstudio') {
      return new LlmSynthesizer(
        {
          kind: 'lmstudio',
          name: 'LM Studio (Local)',
          model: model || 'local-model',
          baseUrl: `${lmsBase}/v1`,
        },
        undefined,
        fetchImpl,
      );
    }
  }

  const lcppBase = (opts?.localEndpoints?.llamacpp ?? 'http://127.0.0.1:8080').replace(/\/+$/, '');
  if (!forced || forced === 'llamacpp') {
    const lcpp = (await probeJson(`${lcppBase}/v1/models`, fetchImpl)) as {
      data?: Array<{ id: string }>;
    } | null;
    const model = opts?.model || pickBestLocalModel(lcpp?.data?.map((d) => d.id) ?? []);
    if (model || forced === 'llamacpp') {
      return new LlmSynthesizer(
        {
          kind: 'llamacpp',
          name: 'llama.cpp Server (Local)',
          model: model || 'local-model',
          baseUrl: `${lcppBase}/v1`,
        },
        undefined,
        fetchImpl,
      );
    }
  }

  return new HeuristicSynthesizer();
}
