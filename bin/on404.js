#!/usr/bin/env node
import fs from 'node:fs';

const distEntry = new URL('../dist/cli.js', import.meta.url);
const entryUrl = fs.existsSync(distEntry)
  ? distEntry
  : new URL('../src/cli.ts', import.meta.url);

const { runCli } = await import(entryUrl.href);

runCli(process.argv.slice(2)).catch((err) => {
  console.error('[on404] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
