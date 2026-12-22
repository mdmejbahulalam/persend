# Security Guidelines

## Rules for every change
1. Tenant data is read and written only inside `db.withTenant()`. `db.platform` needs a written reason.
2. New table with `organization_id`: add RLS, policy and composite FKs in its migration (a test fails otherwise).
3. Every endpoint declares its permission; resource-level access is checked in the service.
4. Validate all input with zod; reject unknown fields. Never return ORM objects directly.
5. No secrets in the repository, logs, URLs or `localStorage`.
6. Rich text is stored as structured JSON and rendered by node type — never `dangerouslySetInnerHTML` of user content. Links allow `http`, `https`, `mailto` only.

## Controls and status
| Control | Plan | Status |
|---|---|---|
| Tenant isolation (RLS + composite FKs) | Database | **Done, tested (Phase 0)** |
| Security headers, request ids, safe errors | API | Done (Phase 0) |
| Env validation, secrets from environment | All | Done (Phase 0) |
| Argon2id, rotation with reuse detection, revocable sessions | identity | **Done, tested** |
| RBAC guards, CSRF, rate limiting (IP and email), lockout | api | **Done, tested** |
| Audit log writes for organization, member and role changes | audit | Done; viewer in Phase 6 |
| Socket authentication and room authorization | realtime | Phase 2 |
| Signed URLs, upload validation, scan hook | files | Phase 3 |
| Webhook signature verification and idempotency | billing | Phase 6 |
| 2FA, SSO, retention, export | enterprise | Done (Phase 7); IP allow-list not built |
| Dependency scanning (`npm audit` in CI) | CI | Done (Phase 0) |

## Notes
- The database owner bypasses RLS by design; the application reaches tenant data only through the
  restricted role. In production the API's login must not be a superuser, and must be a member of `persend_app`.
- Audit logs are append-only for the application role (no UPDATE/DELETE grant).
- Report vulnerabilities privately to the project owner.

## Meetings
- Passes are signed by the API, last 10 minutes, and are bound to one room and one member. The key never leaves
  the server.
- A pass already issued cannot be revoked, so people who lose access are removed from the running room at once,
  and every live room is re-checked every 30 seconds. LiveKit may still admit a kept pass until it expires; the
  next check removes it.
- Media is encrypted in transit but not end-to-end; the video server can read it.

## Billing and platform administration
- Payment state comes only from webhooks with a valid Stripe signature over the raw body; each event is applied
  once, and the subscription is re-read from Stripe so late notices cannot roll it back. No card data is handled.
- Platform access is granted only by a command on the server. The console shows counts and account details, never
  messages or files, and its changes are audit logged.
- Platform accounts must use two-factor sign-in in production.
- With sign-ups closed, the answer to registering reveals whether an address has a pending invitation.

## Sign-in security and integrations
- Authenticator codes and recovery codes work once; wrong codes count towards the account lockout. Seeds, client
  secrets and webhook secrets are encrypted (AES-256-GCM); recovery codes and API keys are stored as digests.
- Single sign-on signs in only addresses on a domain the organization proved by DNS, and one organization per
  domain. A domain owner also controls that domain's mail, so it can reach those accounts; a second factor the
  person set up is still required. Platform administrators are never signed in this way.
- Owners can still use a password when single sign-on is compulsory, so a broken provider cannot lock them out.
- Addresses customers type in are fetched only over https, never from private networks, without redirects.
- Only content everyone in the organization can see leaves through export, webhooks or API keys.
- Retention removes message text and files for good. It does not reach existing backups, exports or webhook
  receivers, and does not cover tasks, comments or announcements.

## Native clients
- Apps get the same revocable sessions as browsers, as bearer tokens. A request that names a bearer token is
  judged by it alone, so cookies cannot be borrowed and no CSRF token is needed.
- A socket without an `Origin` must bring a token; cookies are read only for the web app's own origin.
- Push text never includes what was written. Single sign-on returns a ticket bound to the app's own secret.

## Known limits
- Lockout after ten failures lets someone who knows an address lock that account for 15 minutes.
- Without Redis, rate limits are per API process. Set `REDIS_URL` when running more than one.
- No content security policy on the web app yet.
- A deleted workspace is hidden at once but its data is not yet purged, and its URL stays reserved.

## Messaging
- Conversation access is checked on every route and socket room; administrators cannot read private channels or
  direct messages they are not in.
- Message content is rebuilt from an allow-list on the server and rendered as elements, never as HTML.
- Mention names come from the server, so a mention cannot pose as someone else.
- Messages are not end-to-end encrypted. Edit history is not kept; deleted text is erased.

## Files and search
- A file is readable by its uploader and members of conversations it is shared in; administrators may delete
  files but not open them.
- Types are detected from content. Only PNG, JPEG and WebP display inline; everything else downloads, sandboxed.
- Uploaded files are **not scanned for malware**; storage is limited only where a plan sets a limit.
- Search, notifications and saved items re-check access every time they are read.
