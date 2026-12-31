import fs from 'node:fs';
import path from 'node:path';
import type { FrontendContext, InferredField, ScannedEndpoint, SqlColumnType } from './types.ts';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.on404', 'dist', 'build', '.next', '.nuxt',
  '.svelte-kit', 'coverage', '.cache', '.turbo', 'ejected',
]);

const ALLOWED_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.svelte', '.html',
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 400;

export function tsTypeToSqlType(tsType: string, fieldName = ''): SqlColumnType {
  const norm = tsType.replace(/\s*\|\s*(null|undefined)/g, '').trim().toLowerCase();
  if (norm === 'boolean' || norm === 'bool') return 'BOOLEAN';
  if (norm === 'number' || norm === 'int' || norm === 'integer') {
    const lowerName = fieldName.toLowerCase();
    if (
      lowerName.includes('price') ||
      lowerName.includes('amount') ||
      lowerName.includes('rate') ||
      lowerName.includes('score') ||
      lowerName.includes('total') ||
      lowerName.includes('cost')
    ) {
      return lowerName.includes('cents') ? 'INTEGER' : 'REAL';
    }
    return 'INTEGER';
  }
  if (norm === 'float' || norm === 'double' || norm === 'decimal') return 'REAL';
  return 'TEXT';
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  if (out.length >= MAX_FILES || !fs.existsSync(dir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) break;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkSourceFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) continue;
      const fullPath = path.join(dir, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.size <= MAX_FILE_BYTES) out.push(fullPath);
      } catch {
        // ignore unreadable file
      }
    }
  }
  return out;
}

function parseObjectFields(body: string): InferredField[] {
  const fields: InferredField[] = [];
  const seen = new Set<string>();
  const lines = body.split(/[;\n]/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line || line.startsWith('*') || line.startsWith('/*')) continue;
    const m = /^([a-zA-Z_][a-zA-Z0-9_]*)(\?)?\s*:\s*(.+?)\s*,?$/.exec(line);
    if (!m) continue;
    const [, name, opt, rawType] = m;
    if (seen.has(name)) continue;
    seen.add(name);
    const tsType = rawType.replace(/,$/, '').trim();
    fields.push({
      name,
      tsType,
      sqlType: tsTypeToSqlType(tsType, name),
      optional: Boolean(opt) || /\bundefined\b|\bnull\b/.test(tsType),
    });
  }
  return fields;
}

function extractTsTypes(content: string): Record<string, InferredField[]> {
  const types: Record<string, InferredField[]> = {};
  const declRe = /(?:export\s+)?(?:interface|type)\s+([A-Z][A-Za-z0-9_]*)\s*(?:=\s*)?\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = declRe.exec(content)) !== null) {
    const [, typeName, body] = m;
    const fields = parseObjectFields(body);
    if (fields.length > 0) {
      types[typeName] = fields;
    }
  }
  return types;
}

function normalizeUrlTemplate(raw: string): string {
  // Strip protocol + host if present (e.g. http://localhost:4040/api/invoices -> /api/invoices)
  let clean = raw.replace(/^https?:\/\/[^/]+/i, '');
  // Strip leading template base URL variable like `${API_URL}/api/invoices`
  clean = clean.replace(/^\$\{[^}]+\}/, '');
  // Strip query string
  clean = clean.split('?')[0];
  // Convert `${id}` or `${invoice.id}` into `:id` or `:param`
  clean = clean.replace(/\$\{([^}]+)\}/g, (_all, expr: string) => {
    const tail = expr.trim().split('.').pop()?.replace(/[^a-zA-Z0-9_]/g, '') || 'id';
    return `:${tail}`;
  });
  if (!clean.startsWith('/')) {
    const apiIdx = clean.indexOf('/api/');
    if (apiIdx !== -1) clean = clean.slice(apiIdx);
    else clean = `/${clean}`;
  }
  return clean.replace(/\/+$/, '') || '/';
}

function detectMethodNear(snippet: string): string[] {
  const methods = new Set<string>();
  const explicit = /method\s*:\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`]/gi;
  let m: RegExpExecArray | null;
  while ((m = explicit.exec(snippet)) !== null) {
    methods.add(m[1].toUpperCase());
  }
  const axiosRe = /axios\s*\.\s*(get|post|put|patch|delete)\s*[<(]/gi;
  while ((m = axiosRe.exec(snippet)) !== null) {
    methods.add(m[1].toUpperCase());
  }
  if (methods.size === 0) methods.add('GET');
  return Array.from(methods);
}

function detectTypeHintNear(snippet: string, allTypes: Record<string, InferredField[]>): string | undefined {
  // Look for generics like fetchJson<Invoice[]> or useState<Invoice[]> or : Promise<Invoice>
  const genericRe = /<\s*([A-Z][A-Za-z0-9_]*)\s*(?:\[\])?\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = genericRe.exec(snippet)) !== null) {
    if (allTypes[m[1]]) return m[1];
  }
  const typeRefRe = /:\s*([A-Z][A-Za-z0-9_]*)\s*(?:\[\])?/g;
  while ((m = typeRefRe.exec(snippet)) !== null) {
    if (allTypes[m[1]]) return m[1];
  }
  return undefined;
}

function guessTypeNameFromResource(resource: string, allTypes: Record<string, InferredField[]>): string | undefined {
  const lower = resource.toLowerCase();
  const singular = lower.endsWith('ies')
    ? lower.slice(0, -3) + 'y'
    : lower.endsWith('s')
      ? lower.slice(0, -1)
      : lower;

  for (const key of Object.keys(allTypes)) {
    const kl = key.toLowerCase();
    if (kl === singular || kl === lower || kl === `${singular}item` || kl === `${singular}record`) {
      return key;
    }
  }
  return undefined;
}

function extractInlinePayloadFields(snippet: string): InferredField[] {
  const fields: InferredField[] = [];
  const seen = new Set<string>();
  const stringifyRe = /JSON\.stringify\s*\(\s*\{([\s\S]{1,400}?)\}\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = stringifyRe.exec(snippet)) !== null) {
    const body = m[1];
    const propRe = /([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::|,|$)/g;
    let pm: RegExpExecArray | null;
    while ((pm = propRe.exec(body)) !== null) {
      const name = pm[1];
      if (seen.has(name)) continue;
      seen.add(name);
      fields.push({ name, tsType: 'string', sqlType: tsTypeToSqlType('string', name) });
    }
  }
  return fields;
}

export function scanFrontendSource(srcDir: string, apiPrefix = '/api'): FrontendContext {
  const absRoot = path.resolve(srcDir);
  const files = walkSourceFiles(absRoot);
  const allTypes: Record<string, InferredField[]> = {};
  const fileContents: Array<{ file: string; content: string }> = [];

  for (const file of files) {
    try {
      const content = fs.readFileSync(file, 'utf8');
      fileContents.push({ file, content });
      const extracted = extractTsTypes(content);
      Object.assign(allTypes, extracted);
    } catch {
      // skip unreadable
    }
  }

  const endpoints: ScannedEndpoint[] = [];
  const prefixEscaped = apiPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Matches string/template literals containing `/api/...`
  const urlLiteralRe = new RegExp(
    `(['"\`])([^'"\`\\n]*?${prefixEscaped}\\/[^'"\`\\n]*)\\1`,
    'g',
  );

  for (const { file, content } of fileContents) {
    const lines = content.split('\n');
    let m: RegExpExecArray | null;
    urlLiteralRe.lastIndex = 0;

    while ((m = urlLiteralRe.exec(content)) !== null) {
      const rawLiteral = m[2];
      const pattern = normalizeUrlTemplate(rawLiteral);
      const offset = m.index;
      const lineIdx = content.slice(0, offset).split('\n').length - 1;
      const startLine = Math.max(0, lineIdx - 4);
      const endLine = Math.min(lines.length, lineIdx + 10);
      const snippet = lines.slice(startLine, endLine).join('\n');

      const methods = detectMethodNear(snippet);
      const segs = pattern.split('/').filter(Boolean);
      const resource = segs[1] || segs[0] || 'item';
      const responseTypeName =
        detectTypeHintNear(snippet, allTypes) ?? guessTypeNameFromResource(resource, allTypes);

      const typeFields = responseTypeName ? allTypes[responseTypeName] ?? [] : [];
      const payloadFields = extractInlinePayloadFields(snippet);

      const merged = new Map<string, InferredField>();
      for (const f of [...typeFields, ...payloadFields]) {
        if (!merged.has(f.name)) merged.set(f.name, f);
      }

      endpoints.push({
        rawPath: rawLiteral,
        pattern,
        methods,
        sourceFile: path.relative(absRoot, file),
        line: lineIdx + 1,
        responseTypeName,
        fields: Array.from(merged.values()),
        snippet,
      });
    }
  }

  return {
    rootDir: absRoot,
    scannedFiles: files.length,
    endpoints,
    types: allTypes,
  };
}

export function findFrontendHintsForResource(
  ctx: FrontendContext | undefined,
  basePath: string,
  resource: string,
): { hints: ScannedEndpoint[]; fields: InferredField[] } {
  if (!ctx) return { hints: [], fields: [] };

  const baseLower = basePath.toLowerCase();
  const hints = ctx.endpoints.filter(
    (ep) =>
      ep.pattern.toLowerCase() === baseLower ||
      ep.pattern.toLowerCase().startsWith(`${baseLower}/`),
  );

  const mergedFields = new Map<string, InferredField>();
  for (const h of hints) {
    for (const f of h.fields) {
      if (!mergedFields.has(f.name)) mergedFields.set(f.name, f);
    }
  }

  // Also check top-level types map directly by resource name even if no fetch generic was found
  const matchedType = guessTypeNameFromResource(resource, ctx.types);
  if (matchedType && ctx.types[matchedType]) {
    for (const f of ctx.types[matchedType]) {
      if (!mergedFields.has(f.name)) mergedFields.set(f.name, f);
    }
  }

  return {
    hints,
    fields: Array.from(mergedFields.values()),
  };
}
