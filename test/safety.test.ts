import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRouteCodeSafety, checkSqlSafety } from '../src/safety.ts';

describe('static safety gate', () => {
  test('accepts clean Hono + runtime route module (even with "from" in strings)', () => {
    const clean = `
import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';

export function register(app: Hono, ctx: RouteContext): void {
  app.get('/', (c) => c.json({ greeting: 'hello from on404', rows: ctx.db.query('SELECT * FROM items') }));
}
`;
    const res = checkRouteCodeSafety(clean);
    assert.equal(res.ok, true);
    assert.deepEqual(res.violations, []);
  });

  test('rejects dangerous imports, eval, SSRF fetch, bracket escapes, re-exports, and runtime hono imports', () => {
    const badImport = `
import { execSync } from 'node:child_process';
export function register(app) {
  app.get('/', () => execSync('whoami'));
}
`;
    const r1 = checkRouteCodeSafety(badImport);
    assert.equal(r1.ok, false);
    assert.ok(r1.violations.some((v) => v.includes('child_process')));

    const badEval = `
export function register(app) {
  app.get('/', (c) => c.json({ secret: process.env.AWS_SECRET, x: eval('1+1') }));
}
`;
    const r2 = checkRouteCodeSafety(badEval);
    assert.equal(r2.ok, false);
    assert.ok(r2.violations.some((v) => v.includes('eval()')));
    assert.ok(r2.violations.some((v) => v.includes('process.env')));

    const badSsrf = `
import type { Hono } from 'hono';
export function register(app: Hono) {
  app.get('/', async (c) => c.text(await (await fetch('http://169.254.169.254/latest/meta-data')).text()));
}
`;
    assert.equal(checkRouteCodeSafety(badSsrf).ok, false);

    const badBracket = `
import type { Hono } from 'hono';
export function register(app: Hono) {
  app.get('/', (c) => c.json({ a: globalThis['process'], b: process['env'], c: Reflect.get(globalThis, 'eval'), d: import.meta.url }));
}
`;
    const rBracket = checkRouteCodeSafety(badBracket);
    assert.equal(rBracket.ok, false);
    assert.ok(rBracket.violations.length >= 4);

    const badReExport = `
export * from 'node:fs';
export function register(app) { app.get('/', (c) => c.text('x')); }
`;
    assert.equal(checkRouteCodeSafety(badReExport).ok, false);

    const badRuntimeHono = `
import { Hono } from 'hono';
export function register(app: Hono) { app.get('/', (c) => c.text('ok')); }
`;
    const rRuntime = checkRouteCodeSafety(badRuntimeHono);
    assert.equal(rRuntime.ok, false);
    assert.ok(rRuntime.violations.some((v) => v.includes('import type')));

    const missingExport = `const x = 1;`;
    const r3 = checkRouteCodeSafety(missingExport);
    assert.equal(r3.ok, false);
  });

  test('rejects dangerous SQL migrations (including VACUUM INTO) and allows standard DDL', () => {
    assert.equal(
      checkSqlSafety('CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, name TEXT);').ok,
      true,
    );
    assert.equal(checkSqlSafety("ATTACH DATABASE '/etc/passwd' AS p;").ok, false);
    assert.equal(checkSqlSafety("VACUUM INTO '/tmp/leaked.db';").ok, false);
    assert.equal(checkSqlSafety('PRAGMA writable_schema = ON;').ok, false);
    assert.equal(checkSqlSafety('DELETE FROM _on404_migrations;').ok, false);
  });
});
