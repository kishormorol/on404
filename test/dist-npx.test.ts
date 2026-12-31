import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

describe('npm / npx dist package execution inside node_modules', () => {
  test('built dist/ executes cleanly under node_modules/on404, compiles routes in an empty folder with no local hono, and ejects', async () => {
    const pkgRoot = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
    const distDir = path.join(pkgRoot, 'dist');
    assert.ok(
      fs.existsSync(path.join(distDir, 'cli.js')),
      'dist/cli.js must exist — run `npm run build` before `npm test`',
    );

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'on404-npx-sim-'));
    const fakeInstallDir = path.join(tmpRoot, 'npx-cache', 'node_modules', 'on404');
    const userProjectDir = path.join(tmpRoot, 'empty-user-app');

    try {
      fs.mkdirSync(fakeInstallDir, { recursive: true });
      fs.mkdirSync(userProjectDir, { recursive: true });

      // Mirror exactly what `npm pack` / `npx on404` installs inside node_modules/on404/
      fs.cpSync(path.join(pkgRoot, 'bin'), path.join(fakeInstallDir, 'bin'), { recursive: true });
      fs.cpSync(distDir, path.join(fakeInstallDir, 'dist'), { recursive: true });
      fs.cpSync(path.join(pkgRoot, 'src'), path.join(fakeInstallDir, 'src'), { recursive: true });
      fs.cpSync(path.join(pkgRoot, 'examples'), path.join(fakeInstallDir, 'examples'), { recursive: true });
      fs.copyFileSync(path.join(pkgRoot, 'package.json'), path.join(fakeInstallDir, 'package.json'));

      // Provide runtime deps (hono + @hono/node-server) inside npx-cache/node_modules/
      const repoNodeModules = path.join(pkgRoot, 'node_modules');
      for (const dep of ['hono', '@hono']) {
        const srcDep = path.join(repoNodeModules, dep);
        const dstDep = path.join(tmpRoot, 'npx-cache', 'node_modules', dep);
        fs.symlinkSync(srcDep, dstDep, 'junction');
      }

      // 1. CLI --version works under node_modules/on404 (would crash with ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING if .ts)
      const versionOut = execFileSync(
        process.execPath,
        [path.join(fakeInstallDir, 'bin', 'on404.js'), '--version'],
        { cwd: userProjectDir, encoding: 'utf8' },
      );
      assert.match(versionOut.trim(), /^on404 v\d+\.\d+\.\d+$/);

      // 2. Import dist/index.js from node_modules/on404 and compile routes in empty userProjectDir (ZERO local node_modules!)
      const distMod = (await import(
        pathToFileURL(path.join(fakeInstallDir, 'dist', 'index.js')).href
      )) as {
        createOn404Server: (cfg: Record<string, unknown>) => Promise<{
          app: { fetch: (req: Request) => Promise<Response> };
          close: () => void;
        }>;
      };

      const dataDir = path.join(userProjectDir, '.on404');
      const server = await distMod.createOn404Server({
        dataDir,
        provider: 'heuristic',
      });

      try {
        const r1 = await server.app.fetch(new Request('http://test.local/api/tasks'));
        assert.equal(r1.status, 200);
        assert.equal(r1.headers.get('X-On404-Source'), 'compiled');

        const r2 = await server.app.fetch(new Request('http://test.local/api/tasks'));
        assert.equal(r2.status, 200);
        assert.equal(r2.headers.get('X-On404-Source'), 'native');
      } finally {
        server.close();
      }

      // 3. CLI `eject` works from inside node_modules/on404 (dist/eject.js reads src/{auth,realtime,storage}.ts cleanly)
      const ejectOutDir = path.join(userProjectDir, 'prod-out');
      const ejectOut = execFileSync(
        process.execPath,
        [path.join(fakeInstallDir, 'bin', 'on404.js'), 'eject', ejectOutDir, '--data', dataDir],
        { cwd: userProjectDir, encoding: 'utf8' },
      );
      assert.ok(ejectOut.includes('Ejected 1 compiled route(s)'));
      assert.ok(fs.existsSync(path.join(ejectOutDir, 'src', 'auth.ts')));
      assert.ok(fs.existsSync(path.join(ejectOutDir, 'src', 'routes', 'tasks.ts')));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
