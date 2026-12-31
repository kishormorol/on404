# Contributing to `on404`

Thanks for helping make `on404` better!

## Local Setup

Requires **Node.js 22.18+ / 24 LTS / 25+** (or Bun):

```bash
npm install
npm run typecheck
npm test
npm run demo
```

## Guidelines

1. **Keep dependencies minimal.** Prefer Node built-ins (`node:sqlite`, `node:crypto`, `node:test`, native `fetch`) and erasable TypeScript syntax (`erasableSyntaxOnly: true`) so Node 24/25 runs `.ts` directly with zero build chain.
2. **Never weaken the safety gate** in `src/safety.ts`. Every generated route must pass static safety validation and `:memory:` SQLite smoke-testing before mounting.
3. **Add tests** under `test/` for every new feature or bug fix, and ensure `npm run typecheck && npm test` passes before opening a PR.
4. **Eject stays zero-lock-in:** Ejected projects (`hono-sqlite`, `hono-postgres`, `fastapi-sqlite`, `fastapi-postgres`) must never import `on404` or any LLM client.
