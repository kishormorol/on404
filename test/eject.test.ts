import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { detectCustomSubRoutes, ejectProject, sqliteDdlToPostgres } from '../src/eject.ts';
import { createOn404Server } from '../src/server.ts';

function findPythonBinary(): string | null {
  for (const bin of ['python3', 'python']) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

describe('on404 eject (standalone production export)', () => {
  test('emits clean standalone Hono + SQLite app with zero on404/LLM dependency that actually runs', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'on404-eject-'));
    const dataDir = path.join(tmpRoot, '.on404');
    const outDir = path.join(tmpRoot, 'prod-server');
    const exampleSrc = fileURLToPath(new URL('../examples/invoice-app/src', import.meta.url));

    const server = await createOn404Server({
      dataDir,
      srcDir: exampleSrc,
      provider: 'heuristic',
    });

    try {
      const r = await server.app.fetch(new Request('http://test.local/api/invoices'));
      assert.equal(r.status, 200);
    } finally {
      server.close();
    }

    try {
      const result = ejectProject({ dataDir, outDir });
      assert.equal(result.routeCount, 1);
      assert.ok(fs.existsSync(path.join(outDir, 'package.json')));
      assert.ok(fs.existsSync(path.join(outDir, 'Dockerfile')));
      assert.ok(fs.existsSync(path.join(outDir, 'src', 'index.ts')));
      assert.ok(fs.existsSync(path.join(outDir, 'src', 'routes', 'invoices.ts')));
      assert.ok(fs.existsSync(path.join(outDir, 'src', 'migrations', '001_init.sql')));
      assert.ok(fs.existsSync(path.join(outDir, 'test', 'routes.test.ts')));

      // Verify ZERO dependency on on404 or LLM libraries in ejected package.json & index.ts
      const pkgText = fs.readFileSync(path.join(outDir, 'package.json'), 'utf8');
      assert.equal(pkgText.includes('on404'), false);
      const indexText = fs.readFileSync(path.join(outDir, 'src', 'index.ts'), 'utf8');
      assert.equal(indexText.includes('compiler'), false);

      // Symlink node_modules from repo so we can live-import and execute the ejected app!
      const repoNodeModules = fileURLToPath(new URL('../node_modules', import.meta.url));
      fs.symlinkSync(repoNodeModules, path.join(outDir, 'node_modules'), 'junction');

      const ejectedMod = (await import(
        pathToFileURL(path.join(outDir, 'src', 'index.ts')).href
      )) as {
        createApp: (dbPath: string) => { app: { fetch: (req: Request) => Promise<Response> }; db: { close: () => void } };
      };

      const { app, db } = ejectedMod.createApp(':memory:');
      try {
        const health = await app.fetch(new Request('http://ejected.local/health'));
        assert.equal(health.status, 200);

        const post = await app.fetch(
          new Request('http://ejected.local/api/invoices', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              invoiceNumber: 'PROD-1',
              clientName: 'Production Client',
              amountCents: 9900,
              status: 'paid',
              dueDate: '2027-05-01',
            }),
          }),
        );
        assert.equal(post.status, 201);

        const list = await app.fetch(new Request('http://ejected.local/api/invoices'));
        assert.equal(list.status, 200);
        const rows = (await list.json()) as Array<{ invoiceNumber: string }>;
        assert.equal(rows.length, 1);
        assert.equal(rows[0].invoiceNumber, 'PROD-1');
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('ejects hono-postgres, fastapi-sqlite, and fastapi-postgres targets with valid DDL and Python syntax', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'on404-eject-multi-'));
    const dataDir = path.join(tmpRoot, '.on404');
    const exampleSrc = fileURLToPath(new URL('../examples/invoice-app/src', import.meta.url));

    const server = await createOn404Server({
      dataDir,
      srcDir: exampleSrc,
      provider: 'heuristic',
    });
    try {
      assert.equal((await server.app.fetch(new Request('http://test.local/api/invoices'))).status, 200);
      // Trigger sub-action heal so /:id/pay is compiled into invoices.ts
      assert.equal(
        (await server.app.fetch(new Request('http://test.local/api/invoices/1/pay', { method: 'POST' }))).status,
        200,
      );
      assert.equal(
        (
          await server.app.fetch(
            new Request('http://test.local/api/auth/signup', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ email: 'a@b.com', password: 'secret' }),
            }),
          )
        ).status,
        201,
      );
      const form = new FormData();
      form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'hi.txt');
      assert.equal((await server.app.fetch(new Request('http://test.local/api/uploads', { method: 'POST', body: form }))).status, 201);
    } finally {
      server.close();
    }

    try {
      // 1. hono-postgres
      const pgOut = path.join(tmpRoot, 'hono-pg');
      const pgRes = ejectProject({ dataDir, outDir: pgOut, target: 'hono-postgres' });
      assert.equal(pgRes.target, 'hono-postgres');
      assert.equal(pgRes.routeCount, 3);
      assert.ok(fs.existsSync(path.join(pgOut, 'docker-compose.yml')));
      const pgSql = fs.readFileSync(path.join(pgOut, 'src/migrations/001_init.sql'), 'utf8');
      assert.ok(pgSql.includes('SERIAL PRIMARY KEY'));
      assert.equal(pgSql.includes('AUTOINCREMENT'), false);
      const pgRoute = fs.readFileSync(path.join(pgOut, 'src/routes/invoices.ts'), 'utf8');
      assert.ok(pgRoute.includes('$1'));
      assert.ok(pgRoute.includes('RETURNING *'));
      assert.ok(pgRoute.includes("app.post('/:id/pay'"), 'hono-postgres should preserve /:id/pay sub-action');
      assert.ok(pgRoute.includes("app.get('/summary'"), 'hono-postgres should preserve /summary');

      // 2. fastapi-sqlite
      const pySqliteOut = path.join(tmpRoot, 'fastapi-sqlite');
      const pySqliteRes = ejectProject({ dataDir, outDir: pySqliteOut, target: 'fastapi-sqlite' });
      assert.equal(pySqliteRes.target, 'fastapi-sqlite');
      assert.equal(pySqliteRes.routeCount, 3);
      assert.ok(fs.existsSync(path.join(pySqliteOut, 'app/main.py')));
      assert.ok(fs.existsSync(path.join(pySqliteOut, 'app/routes/invoices.py')));
      assert.ok(fs.existsSync(path.join(pySqliteOut, 'app/routes/auth.py')));
      assert.ok(fs.existsSync(path.join(pySqliteOut, 'app/routes/uploads.py')));
      const pyInvRoute = fs.readFileSync(path.join(pySqliteOut, 'app/routes/invoices.py'), 'utf8');
      assert.ok(pyInvRoute.includes('/{item_id}/pay'), 'fastapi should preserve /:id/pay sub-action');
      assert.ok(pyInvRoute.includes('/summary'), 'fastapi should preserve /summary');

      // 3. fastapi-postgres
      const pyPgOut = path.join(tmpRoot, 'fastapi-pg');
      const pyPgRes = ejectProject({ dataDir, outDir: pyPgOut, target: 'fastapi-postgres' });
      assert.equal(pyPgRes.target, 'fastapi-postgres');
      assert.ok(fs.existsSync(path.join(pyPgOut, 'docker-compose.yml')));
      const pyPgReqs = fs.readFileSync(path.join(pyPgOut, 'requirements.txt'), 'utf8');
      assert.ok(pyPgReqs.includes('psycopg'));

      // Compile-check every emitted Python file when Python is available!
      const pythonBin = findPythonBinary();
      if (pythonBin) {
        for (const dir of [pySqliteOut, pyPgOut]) {
          const pyFiles = [
            'app/main.py',
            'app/db.py',
            'app/auth.py',
            'app/realtime.py',
            'app/storage.py',
            'app/routes/invoices.py',
            'app/routes/auth.py',
            'app/routes/uploads.py',
            'tests/test_api.py',
          ].map((f) => path.join(dir, f));
          execFileSync(pythonBin, ['-m', 'py_compile', ...pyFiles]);
        }
      }

      // 4. Custom sub-route detector, DDL translator + invalid target validation
      const detected = detectCustomSubRoutes(
        `app.get('/summary', () => {}); app.post('/:id/approve', () => {}); app.get('/custom-report', () => {});`,
      );
      assert.equal(detected.hasSummary, true);
      assert.equal(detected.actions[0].action, 'approve');
      assert.equal(detected.actions[0].statusValue, 'approved');
      assert.deepEqual(detected.otherCustom, ['GET /custom-report']);

      assert.ok(sqliteDdlToPostgres('id INTEGER PRIMARY KEY AUTOINCREMENT, x REAL').includes('DOUBLE PRECISION'));
      assert.throws(
        () => ejectProject({ dataDir, outDir: path.join(tmpRoot, 'bad'), target: 'invalid' as never }),
        /Unsupported eject target/,
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
