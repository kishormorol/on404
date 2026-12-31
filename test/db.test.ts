import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { On404Database } from '../src/db.ts';

describe('On404Database (native SQLite + migration queue + clone)', () => {
  test('serializes migrations, rolls back invalid SQL, and isolates in-memory clones', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'on404-db-'));
    const db = new On404Database(path.join(tmpDir, 'dev.db'));
    try {
      await Promise.all([
        db.applyMigration('m1', 'CREATE TABLE IF NOT EXISTS alpha (id INTEGER PRIMARY KEY, name TEXT);'),
        db.applyMigration('m2', 'CREATE TABLE IF NOT EXISTS beta (id INTEGER PRIMARY KEY, score REAL);'),
      ]);

      // Invalid SQL rolls back cleanly without corrupting the queue
      await assert.rejects(
        () => db.applyMigration('bad', 'CREATE TABLE gamma (id INTEGER); INVALID SYNTAX HERE;'),
      );

      // Unsafe SQL is rejected before execution
      await assert.rejects(
        () => db.applyMigration('unsafe', "ATTACH DATABASE '/tmp/x.db' AS x;"),
      );

      // Queue still works after rejection
      await db.applyMigration('m3', 'CREATE TABLE IF NOT EXISTS delta (id INTEGER PRIMARY KEY);');
      db.run('INSERT INTO alpha (name) VALUES (?)', ['first']);

      const tables = db.listTables().map((t) => t.name);
      assert.deepEqual(tables, ['alpha', 'beta', 'delta']);
      assert.equal(db.getTableRows('alpha').length, 1);

      // In-memory clone copies schema + rows and isolates mutations
      const clone = db.cloneToMemory();
      try {
        assert.equal(clone.getTableRows('alpha').length, 1);
        clone.run('INSERT INTO alpha (name) VALUES (?)', ['only-in-clone']);
        assert.equal(clone.getTableRows('alpha').length, 2);
        assert.equal(db.getTableRows('alpha').length, 1);
      } finally {
        clone.close();
      }
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
