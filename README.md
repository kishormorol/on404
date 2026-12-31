<p align="center">
  <img src="docs/banner.svg" alt="on404 — The backend that doesn't exist until you call it" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/kishormorol/on404/actions/workflows/ci.yml"><img src="https://github.com/kishormorol/on404/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.18%20%7C%20bun-10b981?style=flat-square" alt="Node 22.18+ or Bun" />
  <img src="https://img.shields.io/badge/deps-2%20(hono)-f59e0b?style=flat-square" alt="2 runtime dependencies" />
  <img src="https://img.shields.io/badge/local--ai-Ollama%20%7C%20oMLX%20%7C%20Zero--LLM-a855f7?style=flat-square" alt="Local AI First" />
  <img src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square" alt="MIT License" />
</p>

# `on404`

**The backend that doesn't exist until you call it.**

Start an empty HTTP server with **0 routes, 0 schemas, and 0 lines of backend code**. Every time your frontend hits a `404`, `on404` reads your frontend TypeScript types, writes a real **Hono + SQLite** route file and migration to disk, verifies it in memory, hot-mounts it, and serves your request.

- **Request #1 (404):** Compiles a real `.ts` route + SQLite table + live SSE stream on disk and seeds realistic rows.
- **Request #2..∞:** Executes the compiled Hono route natively in **<1ms with 0 LLM calls and $0 cost**.
- **Built-in batteries:** Zero-config JWT/cookie Auth, real-time SSE streaming (`/stream`), multipart file uploads + local S3-style object storage, and `/_404` Mission Control + Interactive API Explorer (`/_404/docs`).
- **Zero lock-in production exit:** Run `on404 eject` to export standalone **Hono + SQLite**, **Hono + PostgreSQL**, **FastAPI + SQLite**, or **FastAPI + PostgreSQL** code with **zero `on404` or AI dependency left anywhere**.

---

## Live Demo

<p align="center">
  <img src="docs/demo.gif" alt="on404 live demo — 404 compilation, 0.3ms native hits, SSE streaming, self-healing /pay, multipart uploads, Mission Control, and API Explorer" width="100%" />
</p>

> Cold `GET /api/invoices` compiles in ~19ms → subsequent hits execute natively in **0.2–0.5ms (0 tokens)** → `POST /api/invoices/7/pay` auto-heals → `POST /api/uploads` stores binary files → inspect/lock/edit live in `/_404`. ([Download crisp 1280p MP4](docs/demo.mp4))

---

## Quick Start (10-Second Interactive Demo)

Try it immediately with the bundled **Invoice Studio** app—works out of the box with **zero API keys** (auto-detects local Ollama / oMLX / LM Studio, cloud API keys, or falls back to the built-in zero-LLM Frontend X-Ray compiler):

```bash
git clone https://github.com/kishormorol/on404
cd on404
npm install
npm run demo
```

Then open:
- **Invoice Studio Demo UI:** `http://127.0.0.1:4040/` (CRUD, live SSE updates, `/pay` self-healing, receipt uploads)
- **Mission Control Dashboard:** `http://127.0.0.1:4040/_404`
- **Interactive API Explorer:** `http://127.0.0.1:4040/_404/docs`
- **OpenAPI 3.1 JSON:** `http://127.0.0.1:4040/_404/openapi.json`

---

## Use With Your Own Frontend

```bash
# Point on404 at your React / Vue / Svelte / Next.js source folder
npx on404 --src ./src --port 4040

# Eject clean standalone production code (zero AI left behind)
npx on404 eject ./server                           # Hono + SQLite (default)
npx on404 eject ./server --target hono-postgres    # Hono + PostgreSQL + docker-compose
npx on404 eject ./server --target fastapi-sqlite   # Python FastAPI + SQLite + pytest
npx on404 eject ./server --target fastapi-postgres # Python FastAPI + PostgreSQL + docker-compose
```

---

## How It Works

```text
Frontend calls GET /api/invoices (or POST /api/uploads, or EventSource /api/invoices/stream)
          │
          ▼
   Already compiled? ── YES ──▶ Native Hono + SQLite (<1ms, 0 tokens)
          │
         NO (404)
          │
          ▼
  1. Frontend X-Ray     Scans --src for TS interfaces, fetch() templates & payload fields
  2. Synthesize         Local Ollama/oMLX, Claude/OpenAI/Gemini, or built-in zero-LLM compiler
  3. 3-Stage Gate       AST safety check ─▶ syntax/load check ─▶ :memory: SQLite smoke test
  4. Atomic Mount       Serialized SQLite migration ─▶ writes .on404/routes/*.ts ─▶ replays request
```

---

## Features Built Into Every Route

| Capability | How to Trigger It | What `on404` Compiles |
|---|---|---|
| **REST CRUD + Search/Pagination** | `GET /api/invoices`, `POST`, `PATCH /:id`, `DELETE /:id` | Parameterized SQLite queries, realistic seeded rows, intentional `404` on missing IDs |
| **Live SSE Event Streaming** | `GET /api/invoices/stream` or `GET /api/events/stream` | Real `text/event-stream` hub; every `POST`/`PATCH`/`DELETE` auto-publishes live events |
| **Multipart File Uploads / S3-Style Storage** | `POST /api/uploads` (`multipart/form-data` or raw bytes) | Lossless binary storage in `.on404/storage/blobs/` with SHA-256 `ETag`, `GET /:id`, `DELETE /:id` |
| **Zero-Config Auth** | `POST /api/auth/signup`, `/login`, `GET /me`, `POST /logout` | `scrypt` password hashing + HMAC-SHA256 JWT + `HttpOnly` cookie sessions |
| **Schema Drift & Sub-Route Auto-Healing** | Send a new field (`notes`) or action (`POST /api/invoices/1/pay`) | Runs `ALTER TABLE ... ADD COLUMN` or adds sub-route without losing existing rows |
| **Static Safety Gate** | Runs on every compile & manual code edit | Blocks `child_process`, `fs`, `eval`, `Function`, `process.env`, `ATTACH DATABASE` |
| **Locking & Live Editing** | `/_404` Mission Control UI | Live edit + hot-reload `.ts` routes, toggle `🔒 Lock`, inspect SQLite tables & uploads |

---

## Compiler Auto-Detection (Local-AI First)

`on404` automatically picks the best compiler available on your machine (or override with `--provider` / `--model`):

1. **Cloud APIs** (if env key set): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`
2. **Local AI servers** (auto-probed on localhost):
   - **oMLX** (`http://127.0.0.1:8000`)
   - **Ollama** (`http://127.0.0.1:11434`)
   - **LM Studio** (`http://127.0.0.1:1234`)
   - **llama.cpp server** (`http://127.0.0.1:8080`)
3. **Built-in Zero-LLM Smart Compiler (`heuristic`):** Uses Frontend X-Ray types + payloads to synthesize real CRUD, Auth, SSE, and Upload Hono routes offline in milliseconds.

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
  --provider <kind>        ollama | omlx | lmstudio | llamacpp | anthropic | openai | gemini | heuristic
  --model <name>           Model override
  --target <target>        hono-sqlite | hono-postgres | fastapi-sqlite | fastapi-postgres
  --no-heal                Disable dev-mode 500/subroute self-healing
```

---

## Requirements & Development

- **Node.js 22.18+ / 24 LTS / 25+** (uses native TypeScript execution + `node:sqlite`, zero `node-gyp` native build) or **Bun**.
- Only 2 runtime dependencies: `hono` and `@hono/node-server`.

```bash
npm run typecheck    # strict tsc --noEmit
npm test             # full unit + HTTP provider + SSE + upload + multi-target eject suite
npm run test:live    # optional live smoke test against active Ollama / oMLX / cloud API key
```

## License

MIT — see [LICENSE](LICENSE).
