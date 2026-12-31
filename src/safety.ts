export interface SafetyCheckResult {
  ok: boolean;
  violations: string[];
}

const FORBIDDEN_IMPORT_MODULES = [
  'child_process',
  'node:child_process',
  'fs',
  'node:fs',
  'fs/promises',
  'node:fs/promises',
  'vm',
  'node:vm',
  'worker_threads',
  'node:worker_threads',
  'os',
  'node:os',
  'net',
  'node:net',
  'dgram',
  'node:dgram',
  'cluster',
  'node:cluster',
  'inspector',
  'node:inspector',
  'dns',
  'node:dns',
  'tls',
  'node:tls',
  'http',
  'https',
  'node:http',
  'node:https',
];

const ALLOWED_TYPE_IMPORTS = new Set([
  'hono',
  '../runtime.ts',
  '../runtime.js',
]);

const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\beval\s*\(/, reason: 'Use of eval() is forbidden in compiled routes' },
  { pattern: /\bnew\s+Function\s*\(/, reason: 'Use of new Function() is forbidden in compiled routes' },
  { pattern: /\bFunction\s*\(/, reason: 'Dynamic Function() construction is forbidden' },
  { pattern: /\brequire\s*\(/, reason: 'Dynamic require() is forbidden; use static ESM imports' },
  { pattern: /\bimport\s*\(/, reason: 'Dynamic import() is forbidden in compiled routes' },
  { pattern: /\bimport\s*\.\s*meta\b/, reason: 'Access to import.meta is forbidden in compiled routes' },
  { pattern: /\bfetch\s*\(/, reason: 'Outbound fetch() is forbidden in compiled routes (prevents SSRF/exfiltration)' },
  { pattern: /\bnew\s+WebSocket\s*\(/, reason: 'Outbound WebSocket connections are forbidden in compiled routes' },
  { pattern: /\bXMLHttpRequest\b/, reason: 'Outbound XMLHttpRequest is forbidden in compiled routes' },
  { pattern: /\bprocess\s*\.\s*(exit|kill|env|binding|dlopen|chdir|mainModule)\b/, reason: 'Direct process control or process.env access is forbidden in compiled routes' },
  { pattern: /\bprocess\s*\[/, reason: 'Bracket property access on process is forbidden in compiled routes' },
  { pattern: /\b(globalThis|global|self)\s*\.\s*(process|eval|Function|fetch|require|Bun|Deno|WebSocket)\b/, reason: 'Direct global runtime escape is forbidden in compiled routes' },
  { pattern: /\b(globalThis|global|self)\s*\[/, reason: 'Dynamic bracket lookup on global objects is forbidden in compiled routes' },
  { pattern: /\bReflect\s*\./, reason: 'Reflect API is forbidden in compiled routes' },
  { pattern: /\bBun\s*\.\s*(spawn|spawnSync|write|file|env)\b/, reason: 'Direct Bun shell/filesystem/env access is forbidden' },
  { pattern: /\bDeno\s*\.\s*(run|Command|env|writeTextFile|remove)\b/, reason: 'Direct Deno shell/filesystem/env access is forbidden' },
  { pattern: /\b(execSync|execFile|spawnSync)\s*\(/, reason: 'Shell execution helpers are forbidden' },
  { pattern: /\bconstructor\s*\[\s*['"]constructor['"]\s*\]/, reason: 'Prototype constructor escape is forbidden' },
];

const FORBIDDEN_SQL_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bATTACH\s+DATABASE\b/i, reason: 'ATTACH DATABASE is forbidden in SQL migrations' },
  { pattern: /\bLOAD_EXTENSION\b/i, reason: 'LOAD_EXTENSION is forbidden in SQL migrations' },
  { pattern: /\bVACUUM\s+INTO\b/i, reason: 'VACUUM INTO is forbidden in SQL migrations' },
  { pattern: /\bPRAGMA\s+writable_schema\b/i, reason: 'PRAGMA writable_schema is forbidden' },
  { pattern: /\bDROP\s+TABLE\s+IF\s+EXISTS\s+_on404_/i, reason: 'Modifying internal _on404_ tables is forbidden' },
  { pattern: /\bDELETE\s+FROM\s+_on404_/i, reason: 'Deleting from internal _on404_ tables is forbidden' },
];

function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

export function checkRouteCodeSafety(code: string): SafetyCheckResult {
  const violations: string[] = [];

  if (!code || !code.trim()) {
    return { ok: false, violations: ['Generated route code is empty'] };
  }

  const cleaned = stripComments(code);

  // Validate all static import and re-export statements (strict syntax to avoid matching "from" inside code/SQL)
  const sideEffectImportRe = /\bimport\s+['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = sideEffectImportRe.exec(cleaned)) !== null) {
    violations.push(`Side-effect import "${match[1]}" is forbidden in compiled routes`);
  }

  const staticImportRe =
    /\bimport\s+(type\s+)?(?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*))?)\s+from\s+['"]([^'"]+)['"]/g;
  while ((match = staticImportRe.exec(cleaned)) !== null) {
    const [, typeKw, specifier] = match;
    if (FORBIDDEN_IMPORT_MODULES.includes(specifier)) {
      violations.push(`Forbidden module import: "${specifier}"`);
    } else if (!ALLOWED_TYPE_IMPORTS.has(specifier)) {
      violations.push(
        `Disallowed import "${specifier}" (only type-only imports from ${Array.from(ALLOWED_TYPE_IMPORTS).join(', ')} are allowed)`,
      );
    } else if (!typeKw) {
      violations.push(
        `Runtime import from "${specifier}" is disallowed; use \`import type\` so routes execute with zero local node_modules dependencies`,
      );
    }
  }

  const reExportRe =
    /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g;
  while ((match = reExportRe.exec(cleaned)) !== null) {
    const specifier = match[1];
    if (FORBIDDEN_IMPORT_MODULES.includes(specifier)) {
      violations.push(`Forbidden module re-export: "${specifier}"`);
    } else {
      violations.push(`Module re-export from "${specifier}" is forbidden in compiled routes`);
    }
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(cleaned)) {
      violations.push(rule.reason);
    }
  }

  // Must export a Hono route builder (`export function register(` or `export default`)
  const hasEntrypoint =
    /export\s+(?:async\s+)?function\s+register\b/.test(cleaned) ||
    /export\s+default\b/.test(cleaned);
  if (!hasEntrypoint) {
    violations.push('Compiled route must export `function register(app, ctx)` or a default Hono instance');
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

export function checkSqlSafety(sql: string): SafetyCheckResult {
  const violations: string[] = [];
  if (!sql || !sql.trim()) {
    return { ok: true, violations: [] };
  }
  for (const rule of FORBIDDEN_SQL_PATTERNS) {
    if (rule.pattern.test(sql)) {
      violations.push(rule.reason);
    }
  }
  return {
    ok: violations.length === 0,
    violations,
  };
}
