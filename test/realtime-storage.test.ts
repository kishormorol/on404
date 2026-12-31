import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { On404Database } from '../src/db.ts';
import { createOn404Server } from '../src/server.ts';
import { LocalObjectStorage } from '../src/storage.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function readChunkText(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 2000,
): Promise<string> {
  const timer = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('Timed out waiting for SSE chunk')), timeoutMs),
  );
  const res = await Promise.race([reader.read(), timer]);
  if (res.done || !res.value) return '';
  return new TextDecoder().decode(res.value);
}

describe('realtime SSE streaming & multipart object storage', () => {
  const exampleSrc = fileURLToPath(new URL('../examples/invoice-app/src', import.meta.url));

  test('streams live SSE created/updated events when CRUD mutations happen', async () => {
    const dataDir = makeTempDir('on404-sse-');
    const server = await createOn404Server({
      dataDir,
      srcDir: exampleSrc,
      provider: 'heuristic',
    });
    const abortCtrl = new AbortController();

    try {
      // Compile /api/invoices first
      const init = await server.app.fetch(new Request('http://test.local/api/invoices'));
      assert.equal(init.status, 200);

      // Subscribe to live SSE stream on /api/invoices/stream
      const sseRes = await server.app.fetch(
        new Request('http://test.local/api/invoices/stream', { signal: abortCtrl.signal }),
      );
      assert.equal(sseRes.status, 200);
      assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));
      assert.ok(sseRes.body);

      const reader = sseRes.body.getReader();
      const firstFrame = await readChunkText(reader);
      assert.ok(firstFrame.includes('event: connected'));

      // Fire a POST mutation and confirm the SSE subscriber receives `event: created` live!
      const postRes = await server.app.fetch(
        new Request('http://test.local/api/invoices', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            invoiceNumber: 'INV-LIVE-1',
            clientName: 'Realtime Corp',
            amountCents: 42000,
            status: 'pending',
            dueDate: '2027-06-01',
          }),
        }),
      );
      assert.equal(postRes.status, 201);

      const liveFrame = await readChunkText(reader);
      assert.ok(liveFrame.includes('event: created'));
      assert.ok(liveFrame.includes('INV-LIVE-1'));

      abortCtrl.abort();
      await reader.cancel();
      assert.equal(server.realtime.getChannelStats().length, 0);
    } finally {
      abortCtrl.abort();
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('compiles standalone SSE pub/sub endpoint on cold 404 (/api/events/stream)', async () => {
    const dataDir = makeTempDir('on404-pubsub-');
    const server = await createOn404Server({ dataDir, provider: 'heuristic' });
    const abortCtrl = new AbortController();

    try {
      const sseRes = await server.app.fetch(
        new Request('http://test.local/api/events/stream', {
          headers: { accept: 'text/event-stream' },
          signal: abortCtrl.signal,
        }),
      );
      assert.equal(sseRes.status, 200);
      assert.equal(sseRes.headers.get('X-On404-Source'), 'compiled');
      assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));

      const reader = sseRes.body!.getReader();
      const connected = await readChunkText(reader);
      assert.ok(connected.includes('event: connected'));

      const pub = await server.app.fetch(
        new Request('http://test.local/api/events/publish', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ event: 'deploy', data: { sha: 'abc123' } }),
        }),
      );
      assert.equal(pub.status, 201);

      const pushed = await readChunkText(reader);
      assert.ok(pushed.includes('event: deploy'));
      assert.ok(pushed.includes('abc123'));

      const history = await server.app.fetch(new Request('http://test.local/api/events'));
      assert.equal(history.status, 200);
      const list = (await history.json()) as Array<{ event: string }>;
      assert.equal(list.length, 1);
      assert.equal(list[0].event, 'deploy');

      abortCtrl.abort();
      await reader.cancel();
    } finally {
      abortCtrl.abort();
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('compiles multipart upload storage route and preserves exact binary bytes (PNG)', async () => {
    const dataDir = makeTempDir('on404-uploads-');
    const server = await createOn404Server({ dataDir, provider: 'heuristic' });

    try {
      // Non-UTF8 binary PNG signature + arbitrary bytes to verify zero UTF-8 corruption
      const binaryBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xfe, 0x7f]);
      const form = new FormData();
      form.append('file', new Blob([binaryBytes], { type: 'image/png' }), 'receipt.png');

      const upRes = await server.app.fetch(
        new Request('http://test.local/api/uploads', { method: 'POST', body: form }),
      );
      assert.equal(upRes.status, 201);
      assert.equal(upRes.headers.get('X-On404-Source'), 'compiled');

      const meta = (await upRes.json()) as {
        id: string;
        url: string;
        filename: string;
        contentType: string;
        sizeBytes: number;
        etag: string;
      };
      assert.equal(meta.filename, 'receipt.png');
      assert.equal(meta.contentType, 'image/png');
      assert.equal(meta.sizeBytes, binaryBytes.byteLength);
      assert.ok(meta.etag.startsWith('"'));

      // Download & assert exact byte-for-byte fidelity
      const dlRes = await server.app.fetch(new Request(`http://test.local${meta.url}`));
      assert.equal(dlRes.status, 200);
      assert.equal(dlRes.headers.get('X-On404-Source'), 'native');
      assert.equal(dlRes.headers.get('content-type'), 'image/png');
      assert.equal(dlRes.headers.get('etag'), meta.etag);
      const downloaded = new Uint8Array(await dlRes.arrayBuffer());
      assert.deepEqual(downloaded, binaryBytes);

      // List + Mission Control /_404/docs & /_404/api/state
      const listRes = await server.app.fetch(new Request('http://test.local/api/uploads'));
      const listed = (await listRes.json()) as Array<{ id: string }>;
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, meta.id);

      const docsRes = await server.app.fetch(new Request('http://test.local/_404/docs'));
      assert.equal(docsRes.status, 200);
      assert.ok((await docsRes.text()).includes('API Explorer'));

      const stateRes = await server.app.fetch(new Request('http://test.local/_404/api/state'));
      const state = (await stateRes.json()) as { objects: Array<{ id: string }> };
      assert.equal(state.objects.length, 1);

      // Delete & verify 404 after delete
      const delRes = await server.app.fetch(
        new Request(`http://test.local${meta.url}`, { method: 'DELETE' }),
      );
      assert.equal(delRes.status, 200);

      const afterDel = await server.app.fetch(new Request(`http://test.local${meta.url}`));
      assert.equal(afterDel.status, 404);
    } finally {
      server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('LocalObjectStorage works in :memory:, enforces max size, and rejects unsafe IDs', () => {
    const db = new On404Database(':memory:');
    const storage = new LocalObjectStorage(':memory:', db, 16);
    try {
      const stored = storage.put({ data: new Uint8Array([1, 2, 3, 4]), filename: 'ok.bin' });
      const fetched = storage.get(stored.id);
      assert.ok(fetched);
      assert.deepEqual(fetched.data, new Uint8Array([1, 2, 3, 4]));
      assert.throws(
        () => storage.put({ data: new Uint8Array(32), filename: 'big.bin' }),
        /exceeds maximum size/,
      );
      assert.equal(storage.get('../etc/passwd'), undefined);
      assert.equal(storage.delete('../etc/passwd'), false);
    } finally {
      db.close();
    }
  });
});
