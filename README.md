<p align="center">
  <a href="https://kishormorol.github.io/on404/">
    <img src="docs/banner.svg" alt="on404 — The backend that doesn't exist until you call it" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://kishormorol.github.io/on404/"><img src="https://img.shields.io/badge/live%20site-kishormorol.github.io%2Fon404-10b981?style=flat-square" alt="Live Site" /></a>
  <a href="https://github.com/kishormorol/on404/actions/workflows/ci.yml"><img src="https://github.com/kishormorol/on404/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/kishormorol/on404/releases/tag/v0.4.0"><img src="https://img.shields.io/badge/release-v0.4.0-f59e0b?style=flat-square" alt="Release v0.4.0" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.18%20%7C%20bun-10b981?style=flat-square" alt="Node 22.18+ or Bun" />
  <img src="https://img.shields.io/badge/runtime%20deps-2%20(hono)-a855f7?style=flat-square" alt="2 runtime dependencies" />
  <img src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <a href="https://kishormorol.github.io/on404/"><strong>Interactive Website &amp; Simulator</strong></a> ·
  <a href="#live-demo">Live Demo</a> ·
  <a href="#quick-start-10-second-demo">Quick Start</a> ·
  <a href="#why-on404">Compare</a> ·
  <a href="#eject-to-production">Eject Targets</a> ·
  <a href="#local-ai-auto-detection">Local AI</a>
</p>

---

# `on404`

**The backend that doesn't exist until you call it.**

Start an empty HTTP server with **0 routes, 0 schemas, and 0 lines of backend code**. Every time your frontend hits a `404`, `on404` reads your frontend TypeScript types, writes a real **Hono + SQLite** route file and migration to disk, verifies it in `:memory:` SQLite, hot-mounts it, and fulfills the request.

- **Request #1 (`404`):** Compiles a real `.ts` route + SQLite table + live SSE stream on disk (`~19ms`) and seeds realistic rows matching your frontend types.
- **Request #2..∞:** Executes the compiled Hono route natively in **0.2–0.5ms with 0 LLM calls and $0 cost**.
- **Batteries included:** Zero-config `scrypt` + JWT Auth, live SSE streaming (`/stream`), lossless binary multipart file uploads (`ETag` + local object storage), `/_404` Mission Control UI, and `/_404/docs` Interactive API Explorer.
- **Zero lock-in production exit:** Run `on404 eject` to export clean standalone **Hono + SQLite**, **Hono + PostgreSQL**, **FastAPI + SQLite**, or **FastAPI + PostgreSQL** code with **zero `on404` or AI dependency left anywhere**.

---

## Live Demo

<p align="center">
  <img src="docs/demo.gif" alt="on404 live demo — 404 compilation, 0.3ms native hits, SSE streaming, self-healing /pay, multipart uploads, Mission Control, and API Explorer" width="100%" />
</p>

> Split-screen capture of `npm run demo`: `.on404/routes/invoices.ts` + `dev.db` materialize on the first `404` → reloads drop to **0.18–0.41ms native (0 tokens)** → `POST /api/invoices/7/pay` auto-heals → `/summary` & `?export=csv` → multipart uploads → `on404 eject`.  
> Watch the **voiced walkthrough + interactive simulator** at **[kishormorol.github.io/on404](https://kishormorol.github.io/on404/)** or grab the 720p narrated video ([docs/demo.mp4](docs/demo.mp4) + [docs/demo.vtt](docs/demo.vtt)).

### Verified Live Local Ollama Benchmark (`qwen2.5-coder:7b` on Apple Silicon)

Run `npm run test:live` to reproduce on your own machine (0 cloud API keys):

| Test Endpoint | Compiler Mode | Status | Time |
|---|---|---:|---:|
| `GET /api/invoices` *(Frontend X-Ray TS types)* | Local Ollama `qwen2.5-coder:7b` | `200 compiled` | `18.5s` |
| `GET /api/invoices` *(2nd call — native hot path)* | **Native Hono + SQLite (0 LLM calls)** | `200 native` | **`0.18ms`** |
| `GET /api/reports/summary` *(custom SQL aggregation)* | Local Ollama `qwen2.5-coder:7b` | `200 compiled` | `13.1s` |
| `GET /api/exports?export=csv` *(custom CSV download)* | Local Ollama `qwen2.5-coder:7b` | `200 compiled` | `7.7s` |
| `POST /api/bookmarks` *(schema inferred from body)* | Local Ollama `qwen2.5-coder:7b` | `201 compiled` | `8.5s` |

---

## Quick Start (10-Second Demo)

Works out of the box with **zero API keys** (auto-detects local Ollama / oMLX / LM Studio, cloud API keys, or falls back to the built-in zero-LLM Frontend X-Ray compiler):

```bash
git clone https://github.com/kishormorol/on404
cd on404
npm install
npm run demo
```

Then open:
- **Invoice Studio Demo UI:** `http://127.0.0.1:4040/` *(CRUD, live SSE updates, `/pay` self-healing, receipt upload)*
- **Mission Control Dashboard:** `http://127.0.0.1:4040/_404` *(live compile feed, TS code editor, `🔒 Lock`, SQLite tables, object storage)*
- **Interactive API Explorer:** `http://127.0.0.1:4040/_404/docs`
- **OpenAPI 3.1 Spec:** `http://127.0.0.1:4040/_404/openapi.json`

### Use With Your Own Frontend

```bash
# Point on404 at your React / Vue / Svelte / Next.js source folder
node ./bin/on404.js --src /path/to/your/src --port 4040
```

---

## Why `on404`?

| Capability | **`on404`** | `json-server` | `PocketBase` | AI Mock Servers |
|---|:---:|:---:|:---:|:---:|
| Zero route/schema boilerplate to start | **Compiles on 404** | Needs `db.json` | Manual collections | Manual prompts |
| Reads frontend TypeScript interfaces | **Frontend X-Ray** | No | No | No |
| Native `<1ms` hot path (0 LLM calls) | **0.2–0.5ms** | Native | Native | LLM per request |
| SQLite + JWT Auth + SSE + Multipart Uploads | **Built in** | Flat JSON only | Built in | Mock JSON |
| Eject standalone Hono / FastAPI + Postgres | **4 prod targets** | Throwaway | Go/SQLite only | Throwaway |

---

## How It Works

```text
Frontend calls GET /api/invoices (or POST /api/uploads, or EventSource /api/invoices/stream)
          │
          ▼
   Already compiled? ── YES ──▶ Native Hono + SQLite (0.2–0.5ms, 0 tokens)
          │
         NO (404)
          │
          ▼
  1. Frontend X-Ray     Scans --src for TS interfaces, fetch() templates & payload fields
  2. Synthesize         Local Ollama/oMLX, Claude/OpenAI/Gemini, or built-in zero-LLM compiler
  3. 3-Stage Gate       Static safety gate ─▶ module load check ─▶ :memory: SQLite smoke test
  4. Atomic Mount       Serialized SQLite migration ─▶ writes .on404/routes/*.ts ─▶ replays request
```

---

## Built-In Capabilities & Safety Guarantees

| Feature | Trigger / Mechanism | Guarantee |
|---|---|---|
| **REST CRUD + Search + Pagination** | `GET/POST/PATCH/DELETE /api/<resource>` | Parameterized SQLite queries, realistic seeded rows, genuine `404` on missing IDs |
| **Live SSE Event Streaming** | `GET /api/<resource>/stream` or `/api/events/stream` | `text/event-stream` pub/sub; every CRUD write auto-publishes live events |
| **Multipart File Uploads** | `POST /api/uploads` (`multipart/form-data` or bytes) | Lossless binary storage in `.on404/storage/blobs/` with SHA-256 `ETag` & 25 MiB cap |
| **Zero-Config Auth** | `POST /api/auth/signup`, `/login`, `GET /me`, `/logout` | `scrypt` password hashing + HMAC-SHA256 JWT + `HttpOnly` cookies |
| **Schema Drift & Sub-Route Healing** | Send a new column or action (`POST /api/invoices/1/pay`) | Runs `ALTER TABLE ADD COLUMN` or adds handler without losing existing rows |
| **Static Safety Gate** | Runs on every compile & manual dashboard edit | Blocks `child_process`, `fs`, `fetch()` (SSRF), `WebSocket`, `eval`, `Function`, `process.env`/bracket escapes, `import.meta`, `ATTACH DATABASE`, and `VACUUM INTO` *(dev-time guardrail; compiler is stripped on `eject`)* |
| **Live Frontend X-Ray** | Auto-rescans `--src` on every cold `404` / heal | Add new TypeScript interfaces in your editor without restarting `on404` |
| **Stampede Protection** | 6 simultaneous `fetch()` calls on page load | Per-resource promise coalescing + serialized atomic SQLite migration queue |
| **Route Freezing** | Click `🔒 Lock` in `/_404` Mission Control | Prevents any automatic healing or refining on hand-edited routes |

---

## Eject to Production

The compiler **only runs in development**. When you're ready to deploy, `eject` strips 100% of compiler/AI code and generates a clean standalone project with migrations, tests, and a `Dockerfile`:

```bash
node ./bin/on404.js eject ./server                           # Hono + SQLite + node:test (default)
node ./bin/on404.js eject ./server --target hono-postgres    # Async Hono + pg + docker-compose.yml
node ./bin/on404.js eject ./server --target fastapi-sqlite   # Python FastAPI + sqlite3 + pytest
node ./bin/on404.js eject ./server --target fastapi-postgres # Python FastAPI + psycopg + docker-compose.yml
```

---

## Local-AI Auto-Detection

`on404` automatically picks the best compiler available on your machine (or override with `--provider` / `--model`):

1. **Cloud APIs** (when env key is set): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`
2. **Local AI servers** (probed in parallel on localhost, automatically filtering out embedding/guard models and stripping `<think>` blocks for DeepSeek-R1 / Qwen3):
   - **oMLX** (`http://127.0.0.1:8000`)
   - **Ollama** (`http://127.0.0.1:11434`) — auto-prefers fast coder models (`qwen3-coder`, `qwen2.5-coder:7b`)
   - **LM Studio** (`http://127.0.0.1:1234`)
   - **llama.cpp server** (`http://127.0.0.1:8080`)
3. **Existing Local Coding CLIs** (use your Claude Pro/Max or ChatGPT Plus/Pro CLI without raw API keys):
   - `--provider claude-cli` (`claude -p`)
   - `--provider codex-cli` (`codex exec`)
4. **Built-in Zero-LLM Smart Compiler (`heuristic`):** Uses Frontend X-Ray types + incoming payloads to synthesize CRUD, `/summary`, `?export=csv`, `/overdue`, Auth, SSE, and Upload routes offline in milliseconds.

---

## CLI Reference

```bash
on404 [dev] [options]      Start the JIT 404 server
on404 demo                 Run the bundled Invoice Studio app + /_404 dashboard
on404 eject [outDir]       Export a standalone production backend
on404 routes               List compiled routes in .on404/manifest.json

Options:
  --port, -p <number>      Port (default: 4040)
  --src <dir>              Frontend folder for Frontend X-Ray scanning
  --prefix <path>          API prefix to intercept (default: /api)
  --data <dir>             State directory (default: ./.on404)
  --provider <kind>        ollama | omlx | lmstudio | llamacpp | anthropic | openai | gemini | claude-cli | codex-cli | heuristic
  --model <name>           Model override
  --target <target>        hono-sqlite | hono-postgres | fastapi-sqlite | fastapi-postgres
  --no-heal                Disable dev-mode 500/subroute self-healing
```

---

## Requirements & Development

- **Node.js 22.18+ / 24 LTS / 25+** (native TypeScript execution + built-in `node:sqlite`, zero `node-gyp` native build) or **Bun**.
- Only **2 runtime dependencies**: `hono` and `@hono/node-server`.

```bash
npm run typecheck    # strict tsc --noEmit
npm run build        # compiles dist/*.js + dist/*.d.ts for npm / npx execution
npm test             # 27 tests across 9 suites (CI verified on Linux + Windows Node 22/24/25 + Bun)
npm run test:live    # optional live check against active Ollama / oMLX / cloud key
```

## Contributing & License

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).  
Released under the [MIT License](LICENSE).
