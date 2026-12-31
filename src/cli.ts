import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { ejectProject, VALID_EJECT_TARGETS } from './eject.ts';
import { createOn404Server } from './server.ts';
import type { CompiledRouteRecord, EjectTarget, ProviderKind } from './types.ts';

const USE_COLOR = !process.env.NO_COLOR && process.stdout.isTTY;
const c = {
  bold: (s: string) => (USE_COLOR ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (USE_COLOR ? `\x1b[2m${s}\x1b[0m` : s),
  green: (s: string) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : s),
  amber: (s: string) => (USE_COLOR ? `\x1b[33m${s}\x1b[0m` : s),
  cyan: (s: string) => (USE_COLOR ? `\x1b[36m${s}\x1b[0m` : s),
  red: (s: string) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : s),
};

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-p' && argv[i + 1]) {
      flags.port = argv[++i];
    } else if (arg === '-h') {
      flags.help = true;
    } else if (arg === '-v') {
      flags.version = true;
    } else {
      positional.push(arg);
    }
  }
  const first = positional[0];
  const known = new Set(['dev', 'demo', 'eject', 'routes', 'help']);
  if (first && known.has(first)) {
    return { command: first, positional: positional.slice(1), flags };
  }
  return { command: 'dev', positional, flags };
}

function printHelp(): void {
  console.log(`
${c.bold('on404')} — The zero-code dev backend that compiles itself on every 404.

${c.bold('Usage:')}
  on404 [dev] [options]          Start the JIT 404 server (default)
  on404 demo [options]           Launch the bundled Invoice App + live /_404 dashboard
  on404 eject [outDir]           Eject clean standalone Hono + SQLite code (zero AI left)
  on404 routes                   List compiled routes in .on404/manifest.json

${c.bold('Options:')}
  --port, -p <number>            Port to listen on (default: 4040)
  --host <addr>                  Host interface (default: 127.0.0.1)
  --src <dir>                    Frontend directory for Frontend X-Ray type scanning
  --prefix <path>                API prefix to compile on 404 (default: /api)
  --data <dir>                   State & routes directory (default: ./.on404)
  --provider <kind>              Force compiler: ollama|omlx|lmstudio|llamacpp|anthropic|openai|gemini|claude-cli|codex-cli|heuristic
  --model <name>                 Override LLM model name
  --target <target>              Eject target: ${VALID_EJECT_TARGETS.join('|')} (default: hono-sqlite)
  --no-heal                      Disable automatic 500/subroute self-healing
  --help, -h                     Show help
`);
}

export async function runCli(argv: string[]): Promise<void> {
  const { command, positional, flags } = parseArgs(argv);

  if (flags.help || command === 'help') {
    printHelp();
    return;
  }

  if (flags.version) {
    const pkg = JSON.parse(
      fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    console.log(`on404 v${pkg.version}`);
    return;
  }

  const dataDir = path.resolve(
    typeof flags.data === 'string' ? flags.data : path.join(process.cwd(), '.on404'),
  );

  if (command === 'routes') {
    const manifestPath = path.join(dataDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      console.log(c.dim('No compiled routes yet. Run `on404` and call any /api/* endpoint.'));
      return;
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      routes?: CompiledRouteRecord[];
    };
    for (const r of manifest.routes ?? []) {
      const lock = r.locked ? ' [LOCKED]' : '';
      console.log(
        `  ${c.green(r.basePath.padEnd(22))} ${c.dim(r.fileName.padEnd(18))} ${r.methods.join(', ')}${c.amber(lock)}`,
      );
    }
    return;
  }

  if (command === 'eject') {
    const outDir = path.resolve(positional[0] || './ejected-backend');
    const target = (typeof flags.target === 'string' ? flags.target : 'hono-sqlite') as EjectTarget;
    const res = ejectProject({ dataDir, outDir, target });
    console.log(
      `\n${c.green('✓')} Ejected ${c.bold(String(res.routeCount))} compiled route(s) [${c.amber(res.target)}] to ${c.cyan(res.outDir)}`,
    );
    if (res.warnings.length > 0) {
      console.log(c.amber('  Notes:'));
      for (const w of res.warnings) {
        console.log(`    • ${w}`);
      }
    }
    console.log(c.dim('  Zero on404 or LLM dependency remains. Next:'));
    console.log(`    cd ${path.relative(process.cwd(), res.outDir) || res.outDir}`);
    if (res.target.startsWith('fastapi')) {
      console.log('    pip install -r requirements.txt && pytest && uvicorn app.main:app --reload\n');
    } else if (res.target === 'hono-postgres') {
      console.log('    docker compose up --build\n');
    } else {
      console.log('    npm install && npm test && npm start\n');
    }
    return;
  }

  const isDemo = command === 'demo';
  const pkgRoot = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
  const demoDir = path.join(pkgRoot, 'examples', 'invoice-app');

  const autoSrc = fs.existsSync(path.join(process.cwd(), 'src'))
    ? path.join(process.cwd(), 'src')
    : undefined;

  const srcDir = isDemo
    ? path.join(demoDir, 'src')
    : typeof flags.src === 'string'
      ? path.resolve(flags.src)
      : autoSrc;

  const effectiveDataDir = isDemo && typeof flags.data !== 'string'
    ? path.join(process.cwd(), '.on404-demo')
    : dataDir;

  const port = Number(flags.port || 4040);
  const host = typeof flags.host === 'string' ? flags.host : '127.0.0.1';
  const apiPrefix = typeof flags.prefix === 'string' ? flags.prefix : '/api';
  const provider = typeof flags.provider === 'string' ? (flags.provider as ProviderKind) : undefined;
  const model = typeof flags.model === 'string' ? flags.model : undefined;
  const autoHeal = flags['no-heal'] !== true;

  const instance = await createOn404Server(
    {
      port,
      host,
      dataDir: effectiveDataDir,
      srcDir,
      apiPrefix,
      provider,
      model,
      autoHeal,
    },
    isDemo ? { staticDir: demoDir } : {},
  );

  const server = serve({
    fetch: instance.app.fetch,
    port,
    hostname: host,
  });

  const fx = instance.getFrontendContext();
  console.log('');
  console.log(`  ${c.bold(c.green('on404'))} ${c.dim('— zero-code JIT backend running')}`);
  console.log(`  ${c.dim('API Server:')}      ${c.cyan(`http://${host}:${port}${apiPrefix}/*`)}`);
  console.log(`  ${c.dim('Mission Control:')} ${c.cyan(`http://${host}:${port}/_404`)}`);
  if (isDemo) {
    console.log(`  ${c.dim('Demo Invoice UI:')} ${c.cyan(`http://${host}:${port}/`)}`);
  }
  console.log(`  ${c.dim('Compiler:')}        ${c.amber(instance.synthesizer.info.name)} ${c.dim(`(${instance.synthesizer.info.model})`)}`);
  console.log(
    `  ${c.dim('Frontend X-Ray:')}  ${
      fx
        ? `${fx.scannedFiles} file(s), ${Object.keys(fx.types).length} type(s), ${fx.endpoints.length} endpoint hint(s)`
        : 'off (pass --src ./src)'
    }`,
  );
  console.log(`  ${c.dim('State Dir:')}       ${effectiveDataDir}`);
  console.log('');

  const shutdown = () => {
    server.close();
    instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
