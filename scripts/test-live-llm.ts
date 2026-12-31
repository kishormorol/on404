import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOn404Server } from '../src/server.ts';
import { detectSynthesizer } from '../src/provider.ts';

async function main(): Promise<void> {
  const synth = await detectSynthesizer();
  console.log(`Detected compiler: ${synth.info.name} (${synth.info.model})`);
  if (synth.info.kind === 'heuristic') {
    console.log(
      'No external LLM key or local Ollama/oMLX server detected. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, or start Ollama/oMLX to run a live LLM compilation test.',
    );
    return;
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'on404-live-llm-'));
  const exampleSrc = path.resolve(new URL('../examples/invoice-app/src', import.meta.url).pathname);
  const server = await createOn404Server({ dataDir, srcDir: exampleSrc, maxRetries: 2 }, { synthesizer: synth });

  const checks: Array<{ name: string; req: () => Request; verify: (res: Response, body: string) => void }> = [
    {
      name: '1. Cold 404 GET /api/invoices (Frontend X-Ray types)',
      req: () => new Request('http://live.local/api/invoices'),
      verify: (res, body) => {
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}: ${body}`);
        const data = JSON.parse(body);
        if (!Array.isArray(data)) throw new Error('Expected JSON array from /api/invoices');
      },
    },
    {
      name: '2. Warm native hit GET /api/invoices (0 LLM calls)',
      req: () => new Request('http://live.local/api/invoices'),
      verify: (res) => {
        if (res.status !== 200 || res.headers.get('X-On404-Source') !== 'native') {
          throw new Error(`Expected native 200, got ${res.status} (${res.headers.get('X-On404-Source')})`);
        }
      },
    },
    {
      name: '3. Cold 404 GET /api/reports/summary (custom SQL aggregation)',
      req: () => new Request('http://live.local/api/reports/summary'),
      verify: (res, body) => {
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}: ${body}`);
        JSON.parse(body);
      },
    },
    {
      name: '4. Cold 404 GET /api/exports?export=csv (CSV export endpoint)',
      req: () => new Request('http://live.local/api/exports?export=csv'),
      verify: (res, body) => {
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}: ${body}`);
        if (!body.trim()) throw new Error('Expected non-empty CSV/body');
      },
    },
    {
      name: '5. Cold 404 POST /api/bookmarks (infer schema from POST body)',
      req: () =>
        new Request('http://live.local/api/bookmarks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'on404', url: 'https://github.com/kishormorol/on404', tags: 'devtools' }),
        }),
      verify: (res, body) => {
        if (res.status !== 201 && res.status !== 200) {
          throw new Error(`Expected 201/200, got ${res.status}: ${body}`);
        }
      },
    },
  ];

  try {
    for (const chk of checks) {
      const res = await server.app.fetch(chk.req());
      const body = await res.text();
      const src = res.headers.get('X-On404-Source');
      const ms = res.headers.get('X-On404-Ms');
      console.log(`  ✓ ${chk.name} → HTTP ${res.status} [${src}, ${ms}ms]`);
      chk.verify(res, body);
    }
    console.log('\nALL 5 LIVE LOCAL LLM STRESS TESTS PASSED!');
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nLIVE LLM STRESS TEST FAILED:', err);
  process.exit(1);
});
