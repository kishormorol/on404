import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HeuristicSynthesizer } from '../src/provider.ts';
import { createOn404Server } from '../src/server.ts';
import type { CodeSynthesizer, CompileArtifact, SynthesisInput } from '../src/types.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('on404 JIT compiler & server end-to-end', () => {
  const exampleSrc = fileURLToPath(new URL('../examples/invoice-app/src', import.meta.url));

  test('compiles on first 404 from Frontend X-Ray, serves native on 2nd call, supports CRUD, sub-action heal, schema drift heal, and persists across restarts', async () => {
    const dataDir = makeTempDir('on404-e2e-');
    let synthCalls = 0;
    const baseSynth = new HeuristicSynthesizer();
    const spySynth: CodeSynthesizer = {
      info: baseSynth.info,
      async synthesize(input: SynthesisInput): Promise<CompileArtifact> {
        synthCalls++;
        return baseSynth.synthesize(input);
      },
    };

    const server = await createOn404Server(
      { dataDir, srcDir: exampleSrc, apiPrefix: '/api', autoHeal: true },
      { synthesizer: spySynth },
    );

    try {
      // 1. Cold 404 -> compiles route using Invoice interface from exampleSrc
      const res1 = await server.app.fetch(new Request('http://test.local/api/invoices'));
      assert.equal(res1.status, 200);
      assert.equal(res1.headers.get('X-On404-Source'), 'compiled');
      assert.equal(synthCalls, 1);

      const seeded = (await res1.json()) as Array<Record<string, unknown>>;
      assert.equal(seeded.length, 6);
      assert.ok('invoiceNumber' in seeded[0]);
      assert.ok('clientName' in seeded[0]);
      assert.ok('amountCents' in seeded[0]);
      assert.ok(fs.existsSync(path.join(dataDir, 'routes', 'invoices.ts')));

      // 2. Warm hit -> runs natively with ZERO synthesizer calls!
      const res2 = await server.app.fetch(new Request('http://test.local/api/invoices'));
      assert.equal(res2.status, 200);
      assert.equal(res2.headers.get('X-On404-Source'), 'native');
      assert.equal(synthCalls, 1);

      // 2b. Summary aggregation, status filter, and CSV export run natively
      const sumRes = await server.app.fetch(new Request('http://test.local/api/invoices/summary'));
      assert.equal(sumRes.status, 200);
      assert.equal(sumRes.headers.get('X-On404-Source'), 'native');
      const sumBody = (await sumRes.json()) as { total: number; sums: { amountCents: number }; byStatus: Record<string, number> };
      assert.equal(sumBody.total, 6);
      assert.ok(sumBody.sums.amountCents > 0);
      assert.ok(sumBody.byStatus.paid >= 1);

      const csvRes = await server.app.fetch(new Request('http://test.local/api/invoices?export=csv'));
      assert.equal(csvRes.status, 200);
      assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'));
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('invoiceNumber'));
      assert.ok(csvText.includes('clientName'));

      const overdueRes = await server.app.fetch(new Request('http://test.local/api/invoices/overdue'));
      assert.equal(overdueRes.status, 200);
      const overdueRows = (await overdueRes.json()) as Array<{ status: string }>;
      assert.ok(overdueRows.every((r) => r.status === 'overdue'));

      // 3. POST create + GET by id + PATCH + intentional 404 on missing id
      const postRes = await server.app.fetch(
        new Request('http://test.local/api/invoices', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            invoiceNumber: 'INV-9999',
            clientName: 'Hyperion',
            amountCents: 125000,
            status: 'pending',
            dueDate: '2027-03-01',
          }),
        }),
      );
      assert.equal(postRes.status, 201);
      assert.equal(postRes.headers.get('X-On404-Source'), 'native');
      const created = (await postRes.json()) as { id: number; clientName: string };
      assert.equal(created.clientName, 'Hyperion');

      const missingRes = await server.app.fetch(new Request('http://test.local/api/invoices/999999'));
      assert.equal(missingRes.status, 404);
      assert.equal(missingRes.headers.get('X-On404-Source'), 'native');
      assert.equal(synthCalls, 1, 'intentional missing-row 404 must NOT trigger recompile');

      // 4. Sub-route auto-heal: POST /api/invoices/:id/pay
      const payRes = await server.app.fetch(
        new Request(`http://test.local/api/invoices/${created.id}/pay`, { method: 'POST' }),
      );
      assert.equal(payRes.status, 200);
      assert.equal(payRes.headers.get('X-On404-Source'), 'healed');
      const paid = (await payRes.json()) as { status: string };
      assert.equal(paid.status, 'paid');

      // Subsequent /pay call is native!
      const payRes2 = await server.app.fetch(
        new Request('http://test.local/api/invoices/1/pay', { method: 'POST' }),
      );
      assert.equal(payRes2.status, 200);
      assert.equal(payRes2.headers.get('X-On404-Source'), 'native');

      // 5. Schema drift auto-heal: POST with brand-new columns `notes` & `currency`
      const driftRes = await server.app.fetch(
        new Request('http://test.local/api/invoices', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            invoiceNumber: 'INV-DRIFT',
            clientName: 'Drift Co',
            amountCents: 5000,
            status: 'draft',
            dueDate: '2027-04-01',
            notes: 'Expedite payment',
            currency: 'EUR',
          }),
        }),
      );
      assert.equal(driftRes.status, 201);
      assert.equal(driftRes.headers.get('X-On404-Source'), 'healed');
      const driftRow = (await driftRes.json()) as { notes: string; currency: string };
      assert.equal(driftRow.notes, 'Expedite payment');
      assert.equal(driftRow.currency, 'EUR');

      // Second sequential drift preserves previous healed columns (`notes`, `currency`)
      const driftRes2 = await server.app.fetch(
        new Request('http://test.local/api/invoices', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            invoiceNumber: 'INV-DRIFT-2',
            clientName: 'Drift Two',
            amountCents: 7500,
            status: 'pending',
            dueDate: '2027-05-01',
            notes: 'Still works',
            currency: 'GBP',
            taxRate: 0.2,
          }),
        }),
      );
      assert.equal(driftRes2.status, 201);
      const driftRow2 = (await driftRes2.json()) as { notes: string; currency: string; taxRate: number };
      assert.equal(driftRow2.notes, 'Still works');
      assert.equal(driftRow2.currency, 'GBP');
      assert.equal(driftRow2.taxRate, 0.2);

      // 6. DELETE created row
      const delRes = await server.app.fetch(
        new Request(`http://test.local/api/invoices/${created.id}`, { method: 'DELETE' }),
      );
      assert.equal(delRes.status, 200);

      // 7. Mission Control UI & Lock toggle
      const uiRes = await server.app.fetch(new Request('http://test.local/_404'));
      assert.equal(uiRes.status, 200);
      assert.ok((await uiRes.text()).includes('Mission Control'));

      const lockRes = await server.app.fetch(
        new Request('http://test.local/_404/api/routes/invoices/lock', { method: 'POST' }),
      );
      assert.equal(lockRes.status, 200);
      const lockBody = (await lockRes.json()) as { locked: boolean };
      assert.equal(lockBody.locked, true);

      // Locked route rejects refine
      const refineRes = await server.app.fetch(
        new Request('http://test.local/_404/api/routes/invoices/refine', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ instruction: 'change sort order' }),
        }),
      );
      assert.equal(refineRes.status, 400);

      // OpenAPI spec contains /api/invoices and current package version
      const oasRes = await server.app.fetch(new Request('http://test.local/_404/openapi.json'));
      const oas = (await oasRes.json()) as { info: { version: string }; paths: Record<string, unknown> };
      assert.ok('/api/invoices' in oas.paths);
      assert.equal(oas.info.version, '0.4.0');

      // API Explorer supports interactive POST/PATCH/DELETE payloads
      const docsHtml = await (await server.app.fetch(new Request('http://test.local/_404/docs'))).text();
      assert.ok(docsHtml.includes('body-in'));
      assert.ok(docsHtml.includes("Try ' + esc(upper)"));
    } finally {
      server.close();
    }

    // 8. Restart server on same dataDir -> hydrates compiled routes with 0 synth calls!
    const synthBeforeRestart = synthCalls;
    const server2 = await createOn404Server(
      { dataDir, srcDir: exampleSrc, apiPrefix: '/api' },
      { synthesizer: spySynth },
    );
    try {
      const hydrated = await server2.app.fetch(new Request('http://test.local/api/invoices'));
      assert.equal(hydrated.status, 200);
      assert.equal(hydrated.headers.get('X-On404-Source'), 'native');
      assert.equal(synthCalls, synthBeforeRestart);
    } finally {
      server2.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('coalesces concurrent 404 stampede on page load into a single compilation', async () => {
    const dataDir = makeTempDir('on404-stampede-');
    let synthCalls = 0;
    const baseSynth = new HeuristicSynthesizer();
    const slowSynth: CodeSynthesizer = {
      info: baseSynth.info,
      async synthesize(input: SynthesisInput): Promise<CompileArtifact> {
        synthCalls++;
        await new Promise((r) => setTimeout(r, 40));
        return baseSynth.synthesize(input);
      },
    };

    const server = await createOn404Server({ dataDir }, { synthesizer: slowSynth });
    try {
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => server.app.fetch(new Request('http://test.local/api/orders'))),
      );
      for (const r of responses) {
        assert.equal(r.status, 200);
      }
      assert.equal(synthCalls, 1, 'all 6 concurrent requests should coalesce into 1 compile');
    } finally {
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('compiles zero-config Auth (/api/auth/signup -> login -> me)', async () => {
    const dataDir = makeTempDir('on404-auth-');
    const server = await createOn404Server({ dataDir, provider: 'heuristic' });
    try {
      const signup = await server.app.fetch(
        new Request('http://test.local/api/auth/signup', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'dev@on404.dev', password: 'secret-password', name: 'Kishor' }),
        }),
      );
      assert.equal(signup.status, 201);
      const { token } = (await signup.json()) as { token: string };
      assert.ok(token.split('.').length === 3);

      const me = await server.app.fetch(
        new Request('http://test.local/api/auth/me', {
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      assert.equal(me.status, 200);
      const meJson = (await me.json()) as { user: { email: string } };
      assert.equal(meJson.user.email, 'dev@on404.dev');
    } finally {
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('retries when LLM produces unsafe code on attempt 1 and succeeds on attempt 2', async () => {
    const dataDir = makeTempDir('on404-retry-');
    let attempt = 0;
    const flakySynth: CodeSynthesizer = {
      info: { kind: 'custom', name: 'FlakyMock', model: 'mock-1' },
      async synthesize(input: SynthesisInput): Promise<CompileArtifact> {
        attempt++;
        if (attempt === 1) {
          return {
            resource: 'notes',
            basePath: '/api/notes',
            tableName: 'notes',
            methods: ['GET'],
            description: 'unsafe attempt',
            migrationSql: 'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT);',
            routeCode: `import { execSync } from 'node:child_process';\nexport function register(app) { app.get('/', (c) => c.text(execSync('id').toString())); }`,
          };
        }
        assert.ok(input.errorContext?.includes('Safety gate'), 'retry should receive safety error');
        return {
          resource: 'notes',
          basePath: '/api/notes',
          tableName: 'notes',
          methods: ['GET'],
          description: 'safe retry',
          migrationSql: 'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT);',
          routeCode: `import type { Hono } from 'hono';\nimport type { RouteContext } from '../runtime.ts';\nexport function register(app: Hono, ctx: RouteContext) { app.get('/', (c) => c.json(ctx.db.query('SELECT * FROM notes'))); }`,
        };
      },
    };

    const server = await createOn404Server({ dataDir, maxRetries: 2 }, { synthesizer: flakySynth });
    try {
      const res = await server.app.fetch(new Request('http://test.local/api/notes'));
      assert.equal(res.status, 200);
      assert.equal(attempt, 2);
    } finally {
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('auto-rescans Frontend X-Ray on cold 404 when new TS interfaces are added live', async () => {
    const tmpRoot = makeTempDir('on404-live-xray-');
    const srcDir = path.join(tmpRoot, 'src');
    const dataDir = path.join(tmpRoot, '.on404');
    fs.mkdirSync(srcDir, { recursive: true });

    const server = await createOn404Server({ dataDir, srcDir, provider: 'heuristic' });
    try {
      // Write a brand-new TypeScript interface AFTER server startup
      fs.writeFileSync(
        path.join(srcDir, 'types.ts'),
        `export interface Shipment {\n  id: number;\n  trackingCode: string;\n  weightGrams: number;\n  status: string;\n}\n`,
        'utf8',
      );

      const res = await server.app.fetch(new Request('http://test.local/api/shipments'));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('X-On404-Source'), 'compiled');
      const rows = (await res.json()) as Array<Record<string, unknown>>;
      assert.ok(rows.length > 0);
      assert.ok('trackingCode' in rows[0], 'should pick up newly added trackingCode field without restart');
      assert.ok('weightGrams' in rows[0], 'should pick up newly added weightGrams field without restart');
    } finally {
      server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
