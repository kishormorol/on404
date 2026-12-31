import fs from 'node:fs';
import path from 'node:path';
import type { AuthHelper } from './auth.ts';
import type { On404Database } from './db.ts';
import { normalizeRoutePattern } from './pattern.ts';
import { RealtimeHub } from './realtime.ts';
import { ensureRuntimeStub, loadRouteAppFromFile } from './router.ts';
import type { DynamicRouteRegistry } from './router.ts';
import { checkRouteCodeSafety, checkSqlSafety } from './safety.ts';
import { findFrontendHintsForResource } from './scanner.ts';
import { LocalObjectStorage } from './storage.ts';
import type {
  CodeSynthesizer,
  CompileArtifact,
  CompiledRouteRecord,
  FrontendContext,
  IncomingRequestSnapshot,
} from './types.ts';

export interface CompilerOptions {
  dataDir: string;
  apiPrefix: string;
  maxRetries: number;
  db: On404Database;
  auth: AuthHelper;
  registry: DynamicRouteRegistry;
  synthesizer: CodeSynthesizer;
  getFrontendContext: () => FrontendContext | undefined;
}

export class RouteCompiler {
  private readonly opts: CompilerOptions;
  private readonly inFlight = new Map<string, Promise<CompiledRouteRecord>>();

  constructor(opts: CompilerOptions) {
    this.opts = opts;
    fs.mkdirSync(path.join(opts.dataDir, 'routes'), { recursive: true });
    fs.mkdirSync(path.join(opts.dataDir, '.staging'), { recursive: true });
    ensureRuntimeStub(opts.dataDir);
  }

  compileForRequest(request: IncomingRequestSnapshot): Promise<CompiledRouteRecord> {
    const frontendCtx = this.opts.getFrontendContext();
    const normalized = normalizeRoutePattern(
      request.path,
      this.opts.apiPrefix,
      frontendCtx?.endpoints ?? [],
    );
    const key = normalized.basePath.toLowerCase();

    const active = this.inFlight.get(key);
    if (active) return active;

    const task = this.runCompilePipeline({
      request,
      normalized,
    }).finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, task);
    return task;
  }

  async healRoute(
    record: CompiledRouteRecord,
    request: IncomingRequestSnapshot,
    errorMessage: string,
  ): Promise<CompiledRouteRecord> {
    if (record.locked) {
      throw new Error(`Route "${record.basePath}" is locked and cannot be auto-healed`);
    }
    const frontendCtx = this.opts.getFrontendContext();
    const normalized = normalizeRoutePattern(
      request.path,
      this.opts.apiPrefix,
      frontendCtx?.endpoints ?? [],
    );
    const existingCode = fs.existsSync(record.filePath)
      ? fs.readFileSync(record.filePath, 'utf8')
      : undefined;

    return this.runCompilePipeline({
      request,
      normalized,
      existingRecord: record,
      existingRouteCode: existingCode,
      initialError: errorMessage,
    });
  }

  async refineRoute(
    record: CompiledRouteRecord,
    instruction: string,
  ): Promise<CompiledRouteRecord> {
    if (record.locked) {
      throw new Error(`Route "${record.basePath}" is locked. Unlock it before refining.`);
    }
    const frontendCtx = this.opts.getFrontendContext();
    const normalized = normalizeRoutePattern(
      record.basePath,
      this.opts.apiPrefix,
      frontendCtx?.endpoints ?? [],
    );
    const existingCode = fs.existsSync(record.filePath)
      ? fs.readFileSync(record.filePath, 'utf8')
      : undefined;

    return this.runCompilePipeline({
      request: {
        method: 'GET',
        path: record.basePath,
        query: {},
        headers: {},
        body: undefined,
      },
      normalized,
      existingRecord: record,
      existingRouteCode: existingCode,
      refineInstruction: instruction,
    });
  }

  private async runCompilePipeline(args: {
    request: IncomingRequestSnapshot;
    normalized: ReturnType<typeof normalizeRoutePattern>;
    existingRecord?: CompiledRouteRecord;
    existingRouteCode?: string;
    initialError?: string;
    refineInstruction?: string;
  }): Promise<CompiledRouteRecord> {
    const start = performance.now();
    const frontendCtx = this.opts.getFrontendContext();
    const { hints, fields } = findFrontendHintsForResource(
      frontendCtx,
      args.normalized.basePath,
      args.normalized.resource,
    );

    let lastError = args.initialError;
    const maxAttempts = Math.max(1, this.opts.maxRetries + 1);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const artifact = await this.opts.synthesizer.synthesize({
        request: args.request,
        normalized: args.normalized,
        frontendHints: hints,
        inferredFields: fields,
        existingSchemaSql: this.opts.db.getSchemaSummary(),
        existingRouteCode: args.existingRouteCode,
        errorContext: lastError,
        refineInstruction: args.refineInstruction,
      });

      const stagedPath = path.join(
        this.opts.dataDir,
        '.staging',
        `${artifact.resource}_${Date.now()}_${attempt}.ts`,
      );

      try {
        await this.verifyArtifact(artifact, stagedPath, args.request);

        if (artifact.migrationSql.trim()) {
          await this.opts.db.applyMigration(
            `${artifact.resource}_v${(args.existingRecord?.version ?? 0) + 1}`,
            artifact.migrationSql,
          );
        }
        if (artifact.seedSql && artifact.seedSql.trim()) {
          const seedSafety = checkSqlSafety(artifact.seedSql);
          if (!seedSafety.ok) {
            throw new Error(`Unsafe seed SQL: ${seedSafety.violations.join('; ')}`);
          }
          this.opts.db.exec(artifact.seedSql);
        }

        const fileName = `${artifact.resource}.ts`;
        const finalPath = path.join(this.opts.dataDir, 'routes', fileName);
        fs.renameSync(stagedPath, finalPath);

        const record: CompiledRouteRecord = {
          id: args.existingRecord?.id ?? artifact.resource,
          resource: artifact.resource,
          basePath: artifact.basePath,
          fileName,
          filePath: finalPath,
          methods: artifact.methods,
          tableName: artifact.tableName,
          locked: args.existingRecord?.locked ?? false,
          compiledAt: new Date().toISOString(),
          compileMs: Math.round(performance.now() - start),
          provider: `${this.opts.synthesizer.info.name} (${this.opts.synthesizer.info.model})`,
          description: artifact.description,
          migrationSql: artifact.migrationSql,
          seedSql: artifact.seedSql,
          version: (args.existingRecord?.version ?? 0) + 1,
        };

        await this.opts.registry.mount(record);
        return record;
      } catch (err) {
        if (fs.existsSync(stagedPath)) {
          fs.unlinkSync(stagedPath);
        }
        lastError = err instanceof Error ? err.message : String(err);
        if (attempt === maxAttempts) {
          throw new Error(`on404 compile failed after ${maxAttempts} attempt(s): ${lastError}`);
        }
      }
    }

    throw new Error('Unreachable compile state');
  }

  private async verifyArtifact(
    artifact: CompileArtifact,
    stagedPath: string,
    request: IncomingRequestSnapshot,
  ): Promise<void> {
    const codeSafety = checkRouteCodeSafety(artifact.routeCode);
    if (!codeSafety.ok) {
      throw new Error(`Safety gate rejected route: ${codeSafety.violations.join('; ')}`);
    }
    const sqlSafety = checkSqlSafety(artifact.migrationSql);
    if (!sqlSafety.ok) {
      throw new Error(`Safety gate rejected SQL: ${sqlSafety.violations.join('; ')}`);
    }
    if (artifact.seedSql) {
      const seedSafety = checkSqlSafety(artifact.seedSql);
      if (!seedSafety.ok) {
        throw new Error(`Safety gate rejected seed SQL: ${seedSafety.violations.join('; ')}`);
      }
    }

    fs.writeFileSync(stagedPath, artifact.routeCode, 'utf8');

    const memDb = this.opts.db.cloneToMemory();
    const memStorage = new LocalObjectStorage(':memory:', memDb);
    const memRealtime = new RealtimeHub();
    const abortCtrl = new AbortController();

    try {
      if (artifact.migrationSql.trim()) {
        await memDb.applyMigration('smoke_migration', artifact.migrationSql);
      }
      if (artifact.seedSql && artifact.seedSql.trim()) {
        memDb.exec(artifact.seedSql);
      }

      const subApp = await loadRouteAppFromFile(stagedPath, {
        db: memDb,
        auth: this.opts.auth,
        realtime: memRealtime,
        storage: memStorage,
      });

      const base = artifact.basePath.replace(/\/+$/, '');
      const cleanReqPath = request.path.replace(/\/+$/, '');
      const subPath = cleanReqPath.startsWith(base)
        ? cleanReqPath.slice(base.length) || '/'
        : '/';

      const qs = new URLSearchParams(request.query).toString();
      const testUrl = `http://smoke.local${subPath}${qs ? `?${qs}` : ''}`;
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
      const contentType = (request.headers['content-type'] || '').toLowerCase();

      let testReq: Request;
      if (hasBody && contentType.includes('multipart/form-data')) {
        const form = new FormData();
        form.append('file', new Blob(['on404-smoke'], { type: 'text/plain' }), 'smoke.txt');
        testReq = new Request(testUrl, {
          method: request.method,
          body: form,
          signal: abortCtrl.signal,
        });
      } else {
        const headers: Record<string, string> = {};
        if (request.headers.accept) headers.accept = request.headers.accept;
        if (hasBody) headers['content-type'] = 'application/json';
        testReq = new Request(testUrl, {
          method: request.method,
          headers,
          body: hasBody && request.body !== undefined ? JSON.stringify(request.body) : undefined,
          signal: abortCtrl.signal,
        });
      }

      const smokeRes = await subApp.fetch(testReq);
      const resCt = (smokeRes.headers.get('content-type') || '').toLowerCase();
      if (resCt.includes('text/event-stream')) {
        // Abort open SSE stream cleanly after confirming 200 status
        abortCtrl.abort();
        await smokeRes.body?.cancel();
      }
      if (smokeRes.status >= 500) {
        const errBody = await smokeRes.text();
        throw new Error(`Smoke test returned HTTP ${smokeRes.status}: ${errBody}`);
      }
    } finally {
      abortCtrl.abort();
      memDb.close();
    }
  }
}
