# `on404` Launch Playbook (GitHub + npm + Show HN + X + Reddit)

Everything ready to copy-paste when you publish `on404`.

---

## 1. Publish to GitHub & npm (5 Minutes)

```bash
cd /Users/kishormorol/on404

# 1. Create public GitHub repo & push
gh repo create on404 --public --source=. --remote=origin --push \
  --description "The zero-code dev backend that compiles real Hono + SQLite routes on every 404 — runs natively in <1ms, ejects to Hono/FastAPI + SQLite/Postgres."

# 2. Add GitHub Topics for discoverability
gh repo edit --add-topic hono,sqlite,typescript,local-ai,ollama,omlx,backend,developer-tools,prototyping,fastapi

# 3. Publish to npm (verify `npm view on404` is free first!)
npm publish --access public
```

---

## 2. Record the 20-Second Launch Video (Highest Leverage Asset!)

Use clean dark mode, 16:9 (1920×1080), 60fps, **no intro, no talking head, fast cuts**:

- **0:00–0:03:** Split screen — left: terminal running `npm run demo` (showing 0 routes compiled); right: browser opens `http://127.0.0.1:4040/` (Invoice Studio).
- **0:03–0:07:** Browser reloads → banner flashes amber **`COMPILED`** → VS Code explorer on left shows `.on404/routes/invoices.ts` + `dev.db` **physically materialize** → Invoice table populates with 6 realistic invoices matching `src/types.ts`.
- **0:07–0:11:** Click **Reload** & **Create Invoice** → banner flips emerald **`NATIVE · 0 TOKENS (0.4ms)`**! Click **Mark Paid** (`POST /api/invoices/1/pay`) → banner flashes violet **`HEALED`**, then **`NATIVE`** on next click!
- **0:11–0:15:** Upload a receipt PNG (`POST /api/uploads`) + flip to **`/_404` Mission Control** showing live SSE feed, generated TypeScript code, `🔒 Lock` button, and SQLite rows.
- **0:15–0:20:** Terminal runs `npx on404 eject ./server --target hono-postgres` and `--target fastapi-sqlite` → end card: **`github.com/kishormorol/on404` — Zero AI left in production.**

Export as both `demo.mp4` (for X/LinkedIn) and a crisp <5MB `demo.gif` (embed right below the hero banner in `README.md`!).

---

## 3. Copy-Paste Launch Posts

### X / Twitter (Attach the 20-second `demo.mp4`!)

> I built **on404** — a dev backend with 0 routes, 0 schemas, and 0 lines of backend code.
>
> Every time your frontend hits a `404`:
> 1. It scans your frontend TypeScript types
> 2. Writes a real **Hono + SQLite** route + migration to disk
> 3. Smoke-tests it in `:memory:` SQLite + runs a static safety gate
> 4. Hot-mounts it & replies `200 OK`
>
> Request #1 compiles. Request #2..∞ runs **natively in <1ms with ZERO LLM calls.**
>
> Works 100% offline with Ollama / oMLX (or zero-LLM mode), includes live SSE streams + multipart uploads + JWT auth, and `on404 eject` exports clean standalone Hono or FastAPI (SQLite/Postgres) with zero AI left behind.
>
> Open source (MIT): `github.com/kishormorol/on404` · Interactive site: `kishormorol.github.io/on404`

---

### Hacker News (Show HN)

**Title:** `Show HN: On404 – A dev backend that writes real Hono + SQLite routes on every 404`

**First comment (post immediately after submitting):**
> Hi HN! I built `on404` because `json-server` breaks down as soon as you need real SQLite persistence, auth, SSE, or file uploads—and most AI mock tools either call an LLM on every request (slow/non-deterministic) or leave you with a throwaway mock.
>
> How `on404` works:
> - **Frontend X-Ray (`--src ./src`):** On a 404 (e.g. `GET /api/invoices`), it statically scans your frontend TS interfaces & `fetch()` template URLs so it returns the exact JSON shape your UI expects and normalizes `/api/invoices/42` → `/api/invoices/:id`.
> - **Compile-once, native hot path:** First 404 writes a real TypeScript Hono route file to `.on404/routes/` and applies a serialized SQLite migration. Every subsequent request runs natively in `<1ms` with zero LLM calls.
> - **3-stage compile gate:** Before mounting any generated route, it runs a static safety check (blocking `child_process`, `fs`, `eval`, `process.env`, `ATTACH DATABASE`), verifies module load, and smoke-tests the incoming request against an ephemeral `:memory:` clone of `dev.db`.
> - **Concurrent mount safety:** Simultaneous 404s on React page load coalesce onto one compilation promise per resource, and schema migrations run through a serialized transaction queue.
> - **Dev-only compiler + clean exit:** `on404 eject` strips 100% of compiler/AI code and outputs standalone Hono (`hono-sqlite`, `hono-postgres`) or FastAPI (`fastapi-sqlite`, `fastapi-postgres`) with tests and Dockerfile.
> - **Zero-key onboarding:** Auto-detects local Ollama / oMLX / LM Studio, cloud API keys, or falls back to a built-in zero-LLM Frontend X-Ray compiler so `npm run demo` works offline out of the box.
>
> Only 2 runtime deps (`hono` + `@hono/node-server`), running on Node 24/25 native TypeScript + `node:sqlite` (or Bun). Would love brutal feedback on the safety gate, schema-drift healing, and eject targets!

---

### Reddit (`r/LocalLLaMA` & `r/webdev`)

- **`r/LocalLLaMA` angle:** *"I built an open-source dev backend (`on404`) that auto-detects local Ollama / oMLX, compiles real Hono + SQLite routes on every 404, and runs natively in <1ms with zero LLM calls after compile (MIT)"*
- **`r/webdev` angle:** *"I got tired of outgrowing `json-server`, so I built `on404`: point your frontend at an empty server and every 404 writes a real Hono + SQLite route on disk (plus auth, SSE, uploads, and `eject` to Hono/FastAPI + Postgres)"*
