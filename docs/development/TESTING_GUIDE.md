# Testing

`npm test` runs every workspace. `npm run typecheck` checks types.

| Level | Tool | Where |
|---|---|---|
| Unit | Vitest | `packages/*/test`, `apps/*/test` |
| Database and isolation | Vitest + real PostgreSQL (embedded, temporary directory) | `packages/database/test` |
| API integration | Vitest + Nest app over HTTP | `apps/api/test` |
| End to end | Playwright (Chromium, Firefox, WebKit) | `e2e/` |

Isolation tests are release blockers. They run as the restricted role and assert that one organization
cannot read, insert into, update or delete another's rows, and that cross-tenant references are rejected.
Every new tenant resource gets an API-level cross-tenant test too.

The embedded server needs no installation; its first run unpacks PostgreSQL binaries from the npm package.

## Load test
`npm run test:perf` loads 200,000 messages into a throwaway database and sends 300 requests, 20 at a time
(add `-- -- --disableConsoleIntercept` to see timings). On the development machine (December 2026) the 95th
percentile was about 0.3 s to open a channel, list conversations or send, and 0.7 s to search.

## End to end
The call test needs the LiveKit binary in `.data/livekit/` (see README) and runs in Chromium only.

`npm run test:e2e` starts its own database, API (port 4200) and production web build (port 3200), so it can run
beside the development servers. Firefox does not start on the current Windows development machine
("side-by-side configuration is incorrect"); run `npx playwright test --project=chromium --project=webkit`
there. CI runs all three.
