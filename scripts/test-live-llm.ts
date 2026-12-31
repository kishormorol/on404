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
  const server = await createOn404Server({ dataDir }, { synthesizer: synth });
  try {
    console.log('Firing live 404: GET /api/bookmarks ...');
    const r1 = await server.app.fetch(new Request('http://live.local/api/bookmarks'));
    console.log(`  1st call -> HTTP ${r1.status} (${r1.headers.get('X-On404-Source')}, ${r1.headers.get('X-On404-Ms')}ms)`);
    if (r1.status !== 200) {
      throw new Error(`Expected 200 on compiled call, got ${r1.status}: ${await r1.text()}`);
    }

    const r2 = await server.app.fetch(new Request('http://live.local/api/bookmarks'));
    console.log(`  2nd call -> HTTP ${r2.status} (${r2.headers.get('X-On404-Source')}, ${r2.headers.get('X-On404-Ms')}ms)`);
    if (r2.headers.get('X-On404-Source') !== 'native') {
      throw new Error('Expected second call to run natively');
    }
    console.log('Live LLM smoke test passed.');
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
