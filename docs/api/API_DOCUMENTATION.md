# API

Base path `/api/v1`. JSON. Interactive OpenAPI at `/api/docs` (non-production).

The full, generated definition is `GET /api/v1/openapi.json`. App sign-in, devices and compatibility rules are in
[NATIVE_CLIENTS.md](NATIVE_CLIENTS.md).

## Implemented (Phases 0–8)
`/organizations/:id` is shortened to `…`.

| Method and path | Permission / access |
|---|---|
| `GET /health`, `GET /health/ready` | public |
| `POST /auth/{register,verify-email,resend-verification,login,refresh,logout,forgot-password,reset-password}` | public, rate limited |
| `GET /me`, `PATCH /me/profile`, `PUT /me/status`, `POST /me/password` | signed in |
| `GET|PUT|DELETE /me/avatar` | signed in |
| `GET /me/sessions`, `DELETE /me/sessions/:sessionId`, `GET /me/login-history` | own only |
| `GET /me/invitations`, `POST /me/invitations/:id/accept` | verified address match |
| `POST /organizations`, `GET /organizations/slug-availability` | signed in (create needs verified email) |
| `GET …`, `GET …/logo` | member |
| `PATCH …`, `PUT …/logo` | organization.update |
| `DELETE …` | organization.delete |
| `GET …/members`, `GET …/members/:memberId/avatar` | member.view (list) / member |
| `PATCH …/members/:memberId` | own title and location, otherwise member.update |
| `PUT …/members/:memberId/status` | member.remove |
| `PUT …/members/:memberId/roles` | role.manage |
| `GET …/roles` · `POST|PATCH|DELETE …/roles[/:roleId]` | member.view · role.manage |
| `GET …/departments` · `POST|PATCH|DELETE …/departments[/:id]` | member.view · department.manage |
| `GET|POST|DELETE …/invitations[/:id]` | member.invite |
| `POST /invitations/lookup` · `POST /invitations/accept` | public · signed in |
| `GET /public-config`, `POST /contact` | public |

### Messaging (all under `…`)
A conversation you are not in answers 404, whatever your role.

| Method and path | Access |
|---|---|
| `GET conversations` · `GET channels` | member (own · joined or joinable) |
| `POST channels` | channel.create; announcement channels also need announcement.publish |
| `POST direct` | member.view and message.send |
| `GET conversations/:id` | in it, or able to join it |
| `PATCH conversations/:id` | channel manager or channel.manage; group title: any participant |
| `POST conversations/:id/join` | public, announcement, or own department channel |
| `POST\|DELETE conversations/:id/members[/:memberId]` | manager; adding to public/private channels: any member of it |
| `GET\|POST conversations/:id/messages` (`beforeSeq`, `limit`) | in it; posting also needs write access |
| `GET conversations/:id/pins` · `GET messages/:id/thread` | in it |
| `PATCH messages/:id` | author |
| `DELETE messages/:id` | author or message.moderate; the text is erased |
| `PUT messages/:id/reactions` `{emoji,on}` · `PUT messages/:id/pin` `{on}` | in it |

`POST …/messages` takes `clientMessageId` (UUID); repeating it returns the first message. `content` is a restricted
editor document (`packages/shared/src/messaging.ts`), never HTML.

### Workplace (all under `…`)
| Method and path | Access |
|---|---|
| `GET notifications` · `POST notifications/read` · `GET\|PUT notification-preferences` | your own |
| `GET\|PUT conversations/:id/preferences` | in the conversation |
| `GET teams` | member.view |
| `POST teams` · `PATCH\|DELETE teams/:id` · `PUT teams/:id/members` | team.manage; team leads only their own |
| `GET files` (`conversationId`) · `GET files/:id/content` | your uploads and files shared in your conversations |
| `POST files` (multipart `file`, 10 MB) | file.upload |
| `DELETE files/:id` | uploader or file.manage |
| `GET\|POST saved` · `DELETE saved/:id` | your own |
| `GET announcements` · `POST announcements/:id/acknowledge` | audience of the announcement |
| `POST announcements` · `DELETE announcements/:id` | announcement.publish |
| `GET search?q=` | only what you can already see |

Messages accept `fileIds` (your own uploads, up to 10); content may be empty when files are attached.

### Projects and tasks (all under `…`)
A project you cannot see answers 404. "Manager" means a manager of that project, or `project.manage`.

| Method and path | Access |
|---|---|
| `GET projects[/:id]` · `GET projects/:id/tasks` | project member or project.manage |
| `POST projects` | project.create |
| `PATCH\|DELETE projects/:id` · `DELETE projects/:id/labels/:labelId` | manager |
| `PUT projects/:id/members` | manager |
| `DELETE projects/:id/members/:memberId` | manager, or yourself |
| `POST projects/:id/labels` · `POST projects/:id/tasks` | project member |
| `GET tasks` (`mine=true`) | your own tasks, or dated tasks in your projects |
| `GET\|PATCH tasks/:id` · `PUT tasks/:id/position` | project member |
| `DELETE tasks/:id` | creator or manager |
| `POST\|DELETE tasks/:id/comments[/:commentId]` · `…/attachments[/:fileId]` | project member (deleting a comment: author or manager) |

Archived projects refuse changes with 409.

### Meetings (all under `…`)
Open to the host, people invited, and members of the conversation the call was started in; others get 404.

| Method and path | Access |
|---|---|
| `GET meetings` (`available` is false without a video server) · `GET meetings/:id` | as above |
| `POST meetings` | meeting.create; for a conversation, also permission to post |
| `POST meetings/:id/join` (returns a 10-minute pass) · `…/leave` | as above |
| `POST meetings/:id/invitations` · `…/end` · `DELETE meetings/:id/participants/:memberId` | host |

Without a video server, creating and joining answer 503.

### Plans and billing
| Method and path | Access |
|---|---|
| `GET /plans` | public |
| `POST /webhooks/stripe` | Stripe signature |
| `GET …/billing` · `POST …/billing/checkout\|change\|cancel\|resume\|portal` | billing.manage |
| `GET\|POST …/support` | organization.update |

Over a plan limit answers 402 `PLAN_LIMIT`. Without Stripe, the billing actions answer 503. Subscription state
changes only through signed webhooks; a request to change or cancel returns 202.

### Sign-in security
`POST /me/two-factor/setup|enable|disable` · `POST /auth/login` takes `code` when asked
(`TWO_FACTOR_REQUIRED`) · `GET /auth/sso/start?email=` → provider → `/auth/sso/callback` ·
`POST /auth/sso/two-factor`. An organization's policy answers 403
`TWO_FACTOR_REQUIRED_BY_ORGANIZATION` or `SSO_REQUIRED`.

### Organization security, data and integrations
| Method and path | Access |
|---|---|
| `GET …/security` · `PUT …/security/policy\|sso\|retention` · `DELETE …/security/sso` | security.manage |
| `POST …/security/domains` · `POST …/domains/:id/verify` · `DELETE …/domains/:id` | security.manage |
| `GET …/export` (one JSON record per line) | organization.export |
| `GET\|POST …/api-keys` · `DELETE …/api-keys/:id` | integration.manage |
| `GET\|POST …/webhooks` · `PATCH\|DELETE …/webhooks/:id` | integration.manage |

### External API (`Authorization: Bearer <api key>`, read only)
`GET /external/members|channels|channels/:id/messages|tasks`, 100 per page, `?after=<last id>`.

### Webhooks
Events: `message.created` (open channels only), `task.created`, `task.updated`, `member.joined`,
`announcement.published` (organization-wide only). Verify `persend-signature: t=<time>,v1=<hex>` as
HMAC-SHA256 of `<time>.<raw body>` with the webhook secret, and reject old times. Failures retry after
1, 5, 30 and 120 minutes. The same event may arrive twice; use its `id`.

### Platform (platform administrators; everyone else gets 404)
`GET /platform/overview|organizations|users|plans|invoices|support|system` ·
`PUT /platform/organizations/:id/status|plan` · `PUT /platform/users/:id/status` ·
`PATCH /platform/plans/:key` · `PUT /platform/support/:id` · `PUT /platform/settings`

Writes need the `x-csrf-token` header equal to the `ps_csrf` cookie (except `/auth/*` and other public routes,
which check `Origin`). Request schemas are in `packages/shared/src/contracts.ts`.

## Conventions
- Auth: cookies. Bearer tokens for native clients arrive with Phase 8.
- Organization-owned resources live under `/organizations/:organizationId/…`. The brief's flat paths
  (`/channels`, `/messages`, …) are nested here so tenancy is explicit in every URL and log line.
- Pagination: `?limit=50&cursor=…` → `{ "data": [], "nextCursor": null }`.
- Errors: `{ "error": { "code": "CHANNEL_NOT_FOUND", "message": "…", "requestId": "…", "details": [] } }`.
  No stack traces. A resource in another tenant returns 404, not 403.
- Creating requests accept `Idempotency-Key`; message sends use `clientMessageId`.
- Rate limits return 429 with `Retry-After`.

## Planned endpoints
| Phase | Group | Paths (org-relative unless starting with `/`) |
|---|---|---|
| 1 | Auth | `/auth/{register,verify-email,login,logout,refresh,forgot-password,reset-password,sessions}` |
| 1 | Me | `/me`, `/me/profile`, `/me/settings`, `/me/organizations` |
| 1 | Organizations | `/organizations`, `/organizations/:id` |
| 1 | Members | `members`, `members/:memberId`, `invitations`, `/invitations/:token/accept`, `roles` |
| 2 | Channels | `channels`, `channels/:id`, `channels/:id/{members,join,leave,pins}` |
| 2 | Conversations | `conversations`, `conversations/:id`, `conversations/:id/{messages,members,read}` |
| 2 | Messages | `messages/:id`, `messages/:id/{reactions,thread,pin,bookmark}` |
| 3 | Productivity | `search`, `notifications`, `notifications/read`, `departments`, `teams`, `files`, `files/:id/download`, `announcements`, `saved` |
| 4 | Work | `projects`, `projects/:id/tasks`, `tasks/:id`, `tasks/:id/comments` |
| 5 | Meetings | `meetings`, `meetings/:id/join` |
| 6 | Billing | `billing/{subscription,invoices,usage}`, `/webhooks/billing/:provider` |
| 6 | Platform admin | `/admin/{organizations,users,subscriptions,plans,analytics,audit-logs}` |
