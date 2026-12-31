#!/usr/bin/env node
import { runCli } from '../src/cli.ts';

runCli(process.argv.slice(2)).catch((err) => {
  console.error('[on404] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
