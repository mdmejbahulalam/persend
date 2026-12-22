# PerSend

Multi-tenant enterprise communication and collaboration SaaS.
**Current state: Phase 8** (the planned roadmap; see its open items). Two-factor sign-in, single sign-on, retention, export, API keys and webhooks are in. Accounts, organizations, the people directory, teams, channels and direct messages,
files, saved items, announcements, notifications, search, projects, tasks, meetings, plans and the
platform console work (meetings need a LiveKit server, online payment needs Stripe). See the [roadmap](docs/DEVELOPMENT_ROADMAP.md).

## Requirements
Node 22.18+, 24.11+ or 26. Docker is optional.

## First run
```powershell
npm install
```
```powershell
npm run setup
```
Start the database and leave it running (no Docker or PostgreSQL install needed; port 5433):
```powershell
npm run dev:db
```
In another terminal, once:
```powershell
npm run db:deploy
```
Then, each in its own terminal:
```powershell
npm run dev:api
```
```powershell
npm run dev:web
```
Web: http://localhost:3000 · API docs: http://localhost:4000/api/docs

Emails (verification, invitations, resets) are not sent in development: they are printed by the API and
saved to `.data/outbox.jsonl`.

### Demo data
```powershell
npm run seed:demo
```
Sign in as `amara@demo.persend.test`. The password is `DEMO_PASSWORD` in `.env`, or printed if that is empty.

### With Docker instead
`docker compose up -d` starts PostgreSQL, Redis and S3-compatible storage; then set
`REDIS_URL=redis://localhost:6379` in `.env` and skip `dev:db`. Run `npm run dev:worker` for background jobs.

## Meetings (optional)
Calls need a [LiveKit](https://github.com/livekit/livekit/releases) server. Put its binary in `.data/livekit/`
(on Windows, `livekit-server.exe` from the `windows_amd64` zip; check it against the release checksums),
run `npm run setup:env` to create local keys, then:

```bash
node scripts/livekit.mjs
```

It listens on this machine only. Restart the API after adding the keys. Without it, meetings stay hidden.

## Platform administration
Run by whoever operates the service, not by an organization. Register and confirm an account, then:

```bash
npm run admin:grant -- you@example.com
```

Sign in and open http://localhost:3000/admin. Add `--revoke` to remove access. Set plan prices and limits under
**plans**; until then nothing is limited and nothing can be bought.

## Commands
| Command | Does |
|---|---|
| `npm test` | All tests, including tenant isolation against a real PostgreSQL |
| `npm run test:e2e` | Browser journeys (first run `npx playwright install`) |
| `npm run typecheck` | Type check |
| `npm run build` | Production build |
| `npm run db:migrate` | Create a migration after a schema change |

## Layout
`apps/{web,api,worker}` · `packages/{shared,database,ui,config}` · `docs/`

## Documentation
[Product](docs/PRODUCT_SPEC.md) · [Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) ·
[Database](docs/database/DATABASE_SCHEMA.md) · [API](docs/api/API_DOCUMENTATION.md) ·
[Real-time](docs/api/REALTIME_EVENTS.md) · [Security](docs/security/SECURITY_GUIDELINES.md) ·
[Design](docs/DESIGN_SYSTEM.md) · [Roadmap](docs/DEVELOPMENT_ROADMAP.md) ·
[Deployment](docs/development/DEPLOYMENT_GUIDE.md) · [Testing](docs/development/TESTING_GUIDE.md) ·
[Changelog](CHANGELOG.md)
