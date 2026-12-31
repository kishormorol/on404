export type SqlColumnType = 'TEXT' | 'INTEGER' | 'REAL' | 'BOOLEAN';

export interface InferredField {
  name: string;
  tsType: string;
  sqlType: SqlColumnType;
  optional?: boolean;
}

export interface ScannedEndpoint {
  rawPath: string;
  pattern: string;
  methods: string[];
  sourceFile: string;
  line: number;
  responseTypeName?: string;
  fields: InferredField[];
  snippet: string;
}

export interface FrontendContext {
  rootDir: string;
  scannedFiles: number;
  endpoints: ScannedEndpoint[];
  types: Record<string, InferredField[]>;
}

export interface NormalizedRoute {
  rawPath: string;
  resource: string;
  basePath: string;
  normalizedPath: string;
  params: string[];
  isCollection: boolean;
  subAction?: string;
}

export interface CompiledRouteRecord {
  id: string;
  resource: string;
  basePath: string;
  fileName: string;
  filePath: string;
  methods: string[];
  tableName: string;
  locked: boolean;
  compiledAt: string;
  compileMs: number;
  provider: string;
  description: string;
  migrationSql: string;
  seedSql?: string;
  version: number;
}

export type RequestSource = 'native' | 'compiled' | 'healed' | 'system' | 'passthrough';

export interface RequestEvent {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  source: RequestSource;
  provider?: string;
  routeId?: string;
  note?: string;
}

export interface CompileArtifact {
  resource: string;
  basePath: string;
  tableName: string;
  methods: string[];
  description: string;
  migrationSql: string;
  seedSql?: string;
  routeCode: string;
}

export interface IncomingRequestSnapshot {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

export type ProviderKind =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'openrouter'
  | 'ollama'
  | 'omlx'
  | 'lmstudio'
  | 'llamacpp'
  | 'claude-cli'
  | 'codex-cli'
  | 'heuristic'
  | 'custom';

export interface LlmProviderInfo {
  kind: ProviderKind;
  name: string;
  model: string;
  baseUrl?: string;
}

export interface CodeSynthesizer {
  readonly info: LlmProviderInfo;
  synthesize(input: SynthesisInput): Promise<CompileArtifact>;
}

export interface SynthesisInput {
  request: IncomingRequestSnapshot;
  normalized: NormalizedRoute;
  frontendHints: ScannedEndpoint[];
  inferredFields: InferredField[];
  existingSchemaSql: string;
  existingRouteCode?: string;
  errorContext?: string;
  refineInstruction?: string;
}

export type EjectTarget = 'hono-sqlite' | 'hono-postgres' | 'fastapi-sqlite' | 'fastapi-postgres';

export interface On404Config {
  port: number;
  host: string;
  dataDir: string;
  srcDir?: string;
  apiPrefix: string;
  provider?: ProviderKind;
  model?: string;
  autoHeal: boolean;
  maxRetries: number;
  quiet: boolean;
  jwtSecret?: string;
}
