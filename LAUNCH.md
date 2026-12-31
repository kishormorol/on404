# `on404` Launch Playbook (npm + Show HN + X + Reddit)

Everything already live and verified:
- **GitHub Repo:** https://github.com/kishormorol/on404 (10 topics set, CI matrix across Linux + Windows Node 22/24/25 + Bun)
- **Live Interactive Site:** https://kishormorol.github.io/on404/
- **Split-Screen Demo Video & GIF:** `docs/demo.mp4` (attach on X/LinkedIn) and `docs/demo.gif` (embedded in `README.md`)
- **Live Local Ollama Benchmark:** 5/5 passed on Apple Silicon `qwen2.5-coder:7b` → **0.18ms native hot path (0 LLM calls)**

---

## 1. Claim `npx on404` on npm (1 Minute — Run Once)

`dist/` builds automatically via `prepublishOnly` and is verified under `node_modules/on404/` in CI:

```bash
cd /Users/kishormorol/on404
npm login
npm publish --access public
```

Verify immediately after publishing:

```bash
npx on404 --version
npx on404 demo
```

---

## 2. Copy-Paste Launch Posts

### X / Twitter (Attach `docs/demo.mp4`!)

> I built **on404** — a dev backend with 0 routes, 0 schemas, and 0 lines of backend code.
>
> Every time your frontend hits a `404`:
> 1. It scans your frontend TypeScript types live
> 2. Writes a real **Hono + SQLite** route + migration to disk
> 3. Runs a static safety gate + smoke-tests in `:memory:` SQLite
> 4. Hot-mounts it & replies `200 OK`
>
> Request #1 compiles (verified 5/5 on local Ollama `qwen2.5-coder:7b`).
> Request #2..∞ runs **natively in 0.18ms with ZERO LLM calls.**
>
> Batteries included: JWT Auth, live SSE streams, binary multipart uploads, `/_404` Mission Control, Claude/Codex CLI & zero-LLM offline mode, plus `on404 eject` to standalone Hono or FastAPI (SQLite/Postgres) with zero AI left behind.
>
> Open source (MIT): `github.com/kishormorol/on404` · Try simulator: `kishormorol.github.io/on404`

---

### Hacker News (Show HN)

**Title:** `Show HN: On404 – A dev backend that writes real Hono + SQLite routes on every 404`

**First comment (post immediately after submitting):**
> Hi HN! I built `on404` because `json-server` breaks down as soon as you need real SQLite persistence, auth, SSE, or file uploads—and most AI mock tools either call an LLM on every request (slow/non-deterministic) or leave you with a throwaway mock.
>
> How `on404` works:
> - **Live Frontend X-Ray (`--src ./src`):** On every cold `404` (e.g. `GET /api/invoices`), it statically rescans your frontend TS interfaces & `fetch()` URL templates so newly added UI types get exact JSON fields on call #1 and `/api/invoices/42` normalizes cleanly to `/api/invoices/:id`.
> - **Compile-once, native hot path:** First `404` writes a real TypeScript Hono route to `.on404/routes/` and applies a serialized SQLite migration. Request #2..∞ executes natively in **0.18–0.5ms with zero LLM calls**.
> - **3-stage compile gate:** Before mounting any generated route, a static safety gate checks for `child_process`, `fs`, outbound `fetch()` (SSRF), `WebSocket`, `eval`, bracket escapes, `import.meta`, `ATTACH DATABASE`, and `VACUUM INTO`, verifies type-only imports, and smoke-tests the incoming request against an ephemeral `:memory:` clone of `dev.db`. *(Clear threat model: this is a dev-time guardrail, not a multi-tenant kernel sandbox — the compiler never runs in production.)*
> - **Concurrent mount safety:** Simultaneous `404`s on React page load coalesce onto one compile promise per resource, and schema migrations run through a serialized transaction queue.
> - **Local-AI & zero-key onboarding:** Auto-detects local Ollama / oMLX / LM Studio / llama.cpp (verified 5/5 live on local `qwen2.5-coder:7b` including SQL `/summary` and `?export=csv`), cloud API keys, `--provider claude-cli` / `codex-cli`, or falls back to a built-in zero-LLM Frontend X-Ray compiler offline.
> - **Clean production exit:** `on404 eject` strips 100% of compiler/AI code and outputs standalone Hono (`hono-sqlite`, `hono-postgres`) or FastAPI (`fastapi-sqlite`, `fastapi-postgres`) with tests, custom sub-actions preserved, and a `Dockerfile`.
>
> Only 2 runtime deps (`hono` + `@hono/node-server`), tested in CI across Linux + Windows (Node 22/24/25) and Bun (`bun:sqlite`). Would love blunt engineering feedback on the safety gate, schema-drift healing, and eject targets!

---

### Reddit (`r/LocalLLaMA`, `r/webdev`, `r/typescript`)

- **`r/LocalLLaMA`:** *"I built an open-source dev backend (`on404`) that auto-detects local Ollama / oMLX (tested 5/5 on `qwen2.5-coder:7b`), compiles real Hono + SQLite routes on every 404, and drops to 0.18ms native execution with 0 LLM calls after compile (MIT)"*
- **`r/webdev`:** *"I got tired of outgrowing `json-server`, so I built `on404`: point your frontend at an empty server and every 404 writes a real Hono + SQLite route on disk (plus auth, SSE, multipart uploads, and `eject` to Hono/FastAPI + Postgres)"*
- **`r/typescript`:** *"Frontend X-Ray: `on404` reads your frontend TypeScript interfaces on every HTTP 404 and compiles real Hono + SQLite routes matching your exact types (`<1ms` native after compile, MIT)"*
