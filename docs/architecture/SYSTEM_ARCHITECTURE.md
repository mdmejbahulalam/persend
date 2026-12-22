# System Architecture

## 1. Shape
A modular monolith API, a separate worker, and a Next.js web client, in one npm-workspaces monorepo.
Microservices are not justified at this scale; module boundaries make later extraction possible.

```
Browser ──HTTPS──▶ web (Next.js) ──/api/* rewrite──▶ api (NestJS: REST + Socket.IO)
   └────────────── WebSocket (/socket.io) ─────────▶   │
                                                       ├─▶ PostgreSQL (source of truth)
                                                       ├─▶ Redis (fan-out, presence, rate limits, queues)
                                                       ├─▶ S3-compatible storage (signed URLs)
                                                       └─▶ providers: email, media, payments, AI
worker (BullMQ) ──▶ PostgreSQL / Redis / S3 / providers
```

## 2. Repository
```
apps/web      Next.js App Router client. No database access.
apps/api      NestJS. All business rules and authorization.
apps/worker   Background jobs and outbox dispatcher.
packages/shared    Permissions, roles, realtime contracts, env parsing. No I/O.
packages/database  Prisma schema, migrations, tenant-scoped client, seed.
packages/ui        Design tokens and shared React components.
packages/config    Shared TypeScript config.
```
Validation schemas and types (`packages/shared/src/contracts.ts`) are shared by API and web. The HTTP client is
small and browser-specific, so it lives in `apps/web/src/lib/api.ts`; it becomes a package when a second client exists.

## 3. API modules (domain boundaries)
identity · organizations · access (RBAC) · messaging · realtime · presence · notifications · files ·
search · directory · announcements · projects · meetings · billing · admin · audit · integrations.

Rules: a module owns its tables; others call its service, not its tables. Controllers validate and
authorize, services hold rules, only services touch the database. Side effects (email, notifications,
search, webhooks) are triggered by domain events, never inline in request handlers.

## 4. Request pipeline
request id → security headers → rate limit → authentication → organization context (membership check)
→ permission guard → zod validation → service → `db.withTenant()` transaction → error filter.

Organization context comes from the path (`/organizations/:organizationId/...`) or the
`X-Organization-Id` header, and is always verified against an active membership. A client-supplied
organization id is a *request*, never proof.

## 5. Multi-tenant strategy
Shared database, shared schema, `organization_id` on every tenant row. Four layers:

1. **API** — membership and permission guards.
2. **Service** — every query runs inside `withTenant(organizationId, …)`.
3. **Row-Level Security** — the transaction switches to role `persend_app` and sets
   `app.organization_id`; policies filter every read and write. A forgotten `WHERE` returns nothing
   from other tenants.
4. **Constraints** — composite foreign keys `(organization_id, x_id)` make it impossible for a row in
   one organization to reference a row in another.

Resource permission (e.g. private channel membership) is separate from tenancy and checked in services;
RLS protects the tenant boundary, not channel privacy.

Unscoped access (`db.platform`) is allowed only for identity, organization lookup at sign-in, platform
admin, billing webhooks and the worker's dispatcher.

## 6. Authentication
- Passwords: Argon2id. Email verification before joining or creating an organization.
- Access token: signed JWT, 15 min, `HttpOnly; Secure; SameSite=Lax` cookie.
- Refresh token: 256-bit random, stored only as SHA-256, cookie scoped to `/api/v1/auth`, rotated on
  every use. Reuse of a rotated token revokes the whole session family.
- CSRF: SameSite plus `Origin` check plus double-submit token on state-changing requests.
- Sessions are rows: listable, revocable; revocation is published to Redis and disconnects sockets.
- Future native clients use the same endpoints with bearer tokens in OS secure storage.
- JWTs carry user and session id only — never roles. Permissions are resolved per request (cached,
  invalidated on change), so role changes apply immediately.

## 7. Authorization
Permissions are code-defined keys (`channel.create`, `member.invite`, …). Roles are per-organization rows
holding a set of keys; seven system roles are created with each organization and custom roles can be added.
A member may hold several roles; permissions are the union. Nobody can grant a permission they do not hold,
and an organization must always keep at least one Owner. Catalog: `packages/shared/src/permissions.ts`.

## 8. Messaging model
`conversations` is the single message container (`CHANNEL`, `DIRECT`, `GROUP`). `channels` is a 1:1
extension holding name, type and topic. Membership, ordering, unread state and authorization are therefore
implemented once.

- Each conversation has a monotonically increasing `last_seq`; a message takes the next `seq` inside the
  insert transaction. History pages by `seq`, never by offset or timestamp.
- `client_message_id` is unique per sender, so retries cannot duplicate.
- Threads: replies carry `thread_root_id`; `message_threads` holds counts; `thread_participants` holds
  follow state. One level only.
- Unread = `last_seq − member.last_read_seq` (approximate after deletions; counts are capped in the UI).
- Delete is soft: content is cleared, the tombstone stays so threads and ordering survive.

## 9. Real time
REST writes, WebSocket notifies. The API commits, writes an `outbox_events` row in the same transaction,
and publishes to rooms after commit; the worker redelivers anything unpublished. Socket.IO uses the Redis
adapter so any number of API instances fan out correctly. Contracts: [REALTIME_EVENTS.md](../api/REALTIME_EVENTS.md).

## 10. Background work
BullMQ queues: email, notifications, files (scan, thumbnails), search, scheduled announcements, reminders,
retention, webhooks, usage metering. Jobs are idempotent and carry `organizationId`.

## 11. Files
From Phase 3: the browser requests an upload slot → API checks permission, type, size and plan quota → presigned PUT to
storage under `org/<organizationId>/…` → client confirms → worker verifies size and content type and scans
→ file becomes `READY`. Downloads are short-lived signed GETs issued after a permission check.

## 12. Search
PostgreSQL `tsvector` generated column with GIN index, behind a `SearchProvider` interface. Permission
filtering is part of the query, never a post-filter.

## 13. Provider interfaces
`EmailProvider`, `StorageProvider`, `MediaProvider` (LiveKit), `PaymentProvider` (Stripe, later Paddle),
`MalwareScanner`, `AiProvider`. An unconfigured provider disables its feature visibly; it never fakes success.

## 14. Key decisions
| Decision | Why | Revisit when |
|---|---|---|
| Modular monolith | One team, simple operations | A module needs independent scaling |
| Shared-schema tenancy + RLS | Cheap per tenant, strong isolation | An enterprise contract requires dedicated DB |
| Opaque rotating refresh tokens | Revocable, theft-detectable | — |
| Outbox in Postgres | No lost events if Redis blips | Throughput demands a log broker |
| npm workspaces | No extra tooling | Build times hurt (then add Turborepo) |
| NestJS | Module structure, guards, gateways, OpenAPI | — |
