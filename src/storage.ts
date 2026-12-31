import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { On404Database } from './db.ts';

export interface StoredObject {
  id: string;
  bucket: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  etag: string;
  createdAt: string;
}

export interface PutObjectInput {
  data: Uint8Array;
  filename: string;
  contentType?: string;
  bucket?: string;
}

const SAFE_ID_RE = /^[a-z0-9_-]{8,64}$/i;
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB

function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'file.bin').replace(/[^\w.\- ]+/g, '_').trim();
  return base || 'file.bin';
}

function sanitizeBucket(bucket?: string): string {
  const clean = (bucket || 'default').toLowerCase().replace(/[^a-z0-9_-]+/g, '');
  return clean || 'default';
}

export class LocalObjectStorage {
  private readonly blobsDir: string;
  private readonly isMemory: boolean;
  private readonly db: On404Database;
  private readonly maxBytes: number;

  constructor(rootDir: string, db: On404Database, maxBytes = DEFAULT_MAX_BYTES) {
    this.isMemory = rootDir === ':memory:';
    this.blobsDir = this.isMemory ? ':memory:' : path.join(rootDir, 'blobs');
    this.db = db;
    this.maxBytes = maxBytes;
    if (!this.isMemory) {
      fs.mkdirSync(this.blobsDir, { recursive: true });
    }
    this.ensureTable();
  }

  private readonly memBlobs = new Map<string, Uint8Array>();

  private ensureTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS _on404_objects (
        id TEXT PRIMARY KEY,
        bucket TEXT NOT NULL DEFAULT 'default',
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        etag TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  }

  private blobPath(id: string): string {
    if (!SAFE_ID_RE.test(id)) {
      throw new Error('Invalid object ID');
    }
    const prefix = id.slice(0, 2);
    return path.join(this.blobsDir, prefix, id);
  }

  put(input: PutObjectInput): StoredObject {
    const bytes = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
    if (bytes.byteLength > this.maxBytes) {
      throw new Error(`Upload exceeds maximum size of ${this.maxBytes} bytes`);
    }

    const id = `obj_${crypto.randomBytes(10).toString('hex')}`;
    const bucket = sanitizeBucket(input.bucket);
    const filename = sanitizeFilename(input.filename);
    const contentType = (input.contentType || 'application/octet-stream').trim();
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const etag = `"${sha256.slice(0, 24)}"`;

    if (this.isMemory) {
      this.memBlobs.set(id, new Uint8Array(bytes));
    } else {
      const target = this.blobPath(id);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    }

    this.db.run(
      `INSERT INTO _on404_objects (id, bucket, filename, content_type, size_bytes, sha256, etag)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, bucket, filename, contentType, bytes.byteLength, sha256, etag],
    );

    const row = this.db.get<{ created_at: string }>(
      'SELECT created_at FROM _on404_objects WHERE id = ?',
      [id],
    );

    return {
      id,
      bucket,
      filename,
      contentType,
      sizeBytes: bytes.byteLength,
      sha256,
      etag,
      createdAt: row?.created_at ?? new Date().toISOString(),
    };
  }

  get(id: string): { meta: StoredObject; data: Uint8Array } | undefined {
    if (!SAFE_ID_RE.test(id)) return undefined;
    const row = this.db.get<{
      id: string;
      bucket: string;
      filename: string;
      content_type: string;
      size_bytes: number;
      sha256: string;
      etag: string;
      created_at: string;
    }>('SELECT * FROM _on404_objects WHERE id = ?', [id]);
    if (!row) return undefined;

    let data: Uint8Array | undefined;
    if (this.isMemory) {
      data = this.memBlobs.get(id);
    } else {
      const file = this.blobPath(id);
      if (fs.existsSync(file)) {
        data = new Uint8Array(fs.readFileSync(file));
      }
    }
    if (!data) return undefined;

    return {
      meta: {
        id: row.id,
        bucket: row.bucket,
        filename: row.filename,
        contentType: row.content_type,
        sizeBytes: row.size_bytes,
        sha256: row.sha256,
        etag: row.etag,
        createdAt: row.created_at,
      },
      data,
    };
  }

  list(bucket?: string): StoredObject[] {
    const rows = bucket
      ? this.db.query<{
          id: string;
          bucket: string;
          filename: string;
          content_type: string;
          size_bytes: number;
          sha256: string;
          etag: string;
          created_at: string;
        }>(
          'SELECT * FROM _on404_objects WHERE bucket = ? ORDER BY created_at DESC LIMIT 200',
          [sanitizeBucket(bucket)],
        )
      : this.db.query<{
          id: string;
          bucket: string;
          filename: string;
          content_type: string;
          size_bytes: number;
          sha256: string;
          etag: string;
          created_at: string;
        }>('SELECT * FROM _on404_objects ORDER BY created_at DESC LIMIT 200');

    return rows.map((r) => ({
      id: r.id,
      bucket: r.bucket,
      filename: r.filename,
      contentType: r.content_type,
      sizeBytes: r.size_bytes,
      sha256: r.sha256,
      etag: r.etag,
      createdAt: r.created_at,
    }));
  }

  delete(id: string): boolean {
    if (!SAFE_ID_RE.test(id)) return false;
    const res = this.db.run('DELETE FROM _on404_objects WHERE id = ?', [id]);
    if (this.isMemory) {
      this.memBlobs.delete(id);
    } else {
      const file = this.blobPath(id);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    return res.changes > 0;
  }
}
