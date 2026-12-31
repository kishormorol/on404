import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectSynthesizer, LlmSynthesizer, parseArtifactJson, pickBestLocalModel } from '../src/provider.ts';
import { createOn404Server } from '../src/server.ts';
import type { SynthesisInput } from '../src/types.ts';

const VALID_WIDGET_ARTIFACT = {
  resource: 'widgets',
  basePath: '/api/widgets',
  tableName: 'widgets',
  methods: ['GET', 'POST'],
  description: 'Widgets API synthesized by mock LLM',
  migrationSql: 'CREATE TABLE IF NOT EXISTS widgets (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL);',
  seedSql: "INSERT INTO widgets (label) SELECT 'Alpha Widget' WHERE NOT EXISTS (SELECT 1 FROM widgets LIMIT 1);",
  routeCode: `import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';

export function register(app: Hono, ctx: RouteContext): void {
  app.get('/', (c) => c.json(ctx.db.query('SELECT * FROM widgets ORDER BY id DESC')));
  app.post('/', async (c) => {
    const body = (await c.req.json()) as { label?: string };
    const res = ctx.db.run('INSERT INTO widgets (label) VALUES (?)', [body.label ?? 'Untitled']);
    return c.json({ id: Number(res.lastInsertRowid), label: body.label ?? 'Untitled' }, 201);
  });
}
`,
};

const SAMPLE_INPUT: SynthesisInput = {
  request: { method: 'GET', path: '/api/widgets', query: {}, headers: {}, body: undefined },
  normalized: {
    rawPath: '/api/widgets',
    resource: 'widgets',
    basePath: '/api/widgets',
    normalizedPath: '/api/widgets',
    params: [],
    isCollection: true,
  },
  frontendHints: [],
  inferredFields: [],
  existingSchemaSql: '',
};

describe('LLM provider adapters & local auto-detection (HTTP wire contract)', () => {
  test('parseArtifactJson parses XML tag blocks, strips <think> blocks, and parses fenced JSON', () => {
    const fenced = 'Here is your route:\n```json\n' + JSON.stringify(VALID_WIDGET_ARTIFACT) + '\n```';
    const parsed = parseArtifactJson(fenced, '/api/widgets', 'widgets');
    assert.equal(parsed.tableName, 'widgets');
    assert.ok(parsed.routeCode.includes('export function register'));

    const thinkingXml = `<think>Let me design the table and route carefully...</think>
<meta>{"resource":"reports","basePath":"/api/reports","tableName":"reports","methods":["GET"],"description":"Reports summary"}</meta>
<migration>CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, total INTEGER);</migration>
<seed>INSERT INTO reports (total) SELECT 42 WHERE NOT EXISTS (SELECT 1 FROM reports LIMIT 1);</seed>
<code>
import type { Hono } from 'hono';
import type { RouteContext } from '../runtime.ts';
export function register(app: Hono, ctx: RouteContext): void {
  app.get('/summary', (c) => c.json(ctx.db.query('SELECT * FROM reports')));
}
</code>`;
    const xmlParsed = parseArtifactJson(thinkingXml, '/api/reports', 'reports');
    assert.equal(xmlParsed.resource, 'reports');
    assert.ok(xmlParsed.migrationSql.includes('CREATE TABLE'));
    assert.ok(xmlParsed.routeCode.includes("app.get('/summary'"));

    assert.throws(() => parseArtifactJson('{"resource":"x"}', '/api/x', 'x'), /routeCode/);
  });

  test('pickBestLocalModel filters out embedding and guard models and prefers fast coder models', () => {
    const picked = pickBestLocalModel([
      'nomic-embed-text:latest',
      'bge-m3:latest',
      'shieldgemma:2b',
      'llama-guard3:8b',
      'llama3.1:8b',
      'qwen2.5-coder:14b',
      'qwen2.5-coder:7b',
    ]);
    assert.equal(picked, 'qwen2.5-coder:7b');
    assert.equal(pickBestLocalModel(['nomic-embed-text:latest', 'bge-m3:latest', 'shieldgemma:2b']), undefined);
  });

  test('Anthropic Messages API adapter sends headers and parses fenced response', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: '```json\n' + JSON.stringify(VALID_WIDGET_ARTIFACT) + '\n```' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const synth = new LlmSynthesizer(
      { kind: 'anthropic', name: 'Anthropic Claude', model: 'claude-sonnet-4', baseUrl: 'http://mock.anthropic' },
      'sk-ant-test',
      fakeFetch,
    );
    const artifact = await synth.synthesize(SAMPLE_INPUT);
    assert.equal(seenUrl, 'http://mock.anthropic/v1/messages');
    assert.equal(seenHeaders['x-api-key'], 'sk-ant-test');
    assert.equal(seenHeaders['anthropic-version'], '2023-06-01');
    assert.equal(artifact.resource, 'widgets');
  });

  test('Gemini GenerateContent API adapter builds endpoint URL and parses candidates payload', async () => {
    let seenUrl = '';
    const fakeFetch: typeof fetch = async (input) => {
      seenUrl = String(input);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(VALID_WIDGET_ARTIFACT) }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const synth = new LlmSynthesizer(
      { kind: 'gemini', name: 'Google Gemini', model: 'gemini-2.5-flash', baseUrl: 'http://mock.gemini' },
      'gem-test-key',
      fakeFetch,
    );
    const artifact = await synth.synthesize(SAMPLE_INPUT);
    assert.equal(
      seenUrl,
      'http://mock.gemini/v1beta/models/gemini-2.5-flash:generateContent?key=gem-test-key',
    );
    assert.equal(artifact.resource, 'widgets');
  });

  test('auto-detects local Ollama coder model, compiles live inside createOn404Server, and falls back when offline', async () => {
    let llmCalls = 0;
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'http://mock.ollama/api/tags') {
        return new Response(
          JSON.stringify({ models: [{ name: 'llama3:8b' }, { name: 'qwen2.5-coder:7b' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'http://mock.ollama/v1/chat/completions') {
        llmCalls++;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(VALID_WIDGET_ARTIFACT) } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('unavailable', { status: 503 });
    };

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'on404-http-llm-'));
    try {
      const detected = await detectSynthesizer({
        env: {},
        fetchImpl: fakeFetch,
        localEndpoints: {
          omlx: 'http://mock.omlx',
          ollama: 'http://mock.ollama',
          lmstudio: 'http://mock.lms',
          llamacpp: 'http://mock.lcpp',
        },
      });
      assert.equal(detected.info.kind, 'ollama');
      assert.equal(detected.info.model, 'qwen2.5-coder:7b');

      const appSrv = await createOn404Server({ dataDir }, { synthesizer: detected });
      try {
        const r1 = await appSrv.app.fetch(new Request('http://test.local/api/widgets'));
        assert.equal(r1.status, 200);
        assert.equal(r1.headers.get('X-On404-Source'), 'compiled');
        const rows = (await r1.json()) as Array<{ label: string }>;
        assert.equal(rows[0].label, 'Alpha Widget');

        const r2 = await appSrv.app.fetch(new Request('http://test.local/api/widgets'));
        assert.equal(r2.status, 200);
        assert.equal(r2.headers.get('X-On404-Source'), 'native');
        assert.equal(llmCalls, 1, 'LLM must be called once; 2nd request runs natively');
      } finally {
        appSrv.close();
      }

      // Falls back cleanly to zero-LLM heuristic when no keys or local servers respond
      const offlineFetch: typeof fetch = async () => {
        throw new Error('ECONNREFUSED');
      };
      const fallback = await detectSynthesizer({
        env: {},
        fetchImpl: offlineFetch,
      });
      assert.equal(fallback.info.kind, 'heuristic');

      // Propagates HTTP 500 error cleanly
      const broken = new LlmSynthesizer(
        { kind: 'openai', name: 'BrokenMock', model: 'm', baseUrl: 'http://mock.bad/v1' },
        'sk-test',
        async () => new Response('rate limited', { status: 429 }),
      );
      await assert.rejects(() => broken.synthesize(SAMPLE_INPUT), /API error 429/);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
