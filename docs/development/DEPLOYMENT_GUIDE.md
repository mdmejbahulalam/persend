# Deployment

Not yet deployed. This records the intended setup.

## Services
`web`, `api`, `worker` (Node 22.18+, 24.11+ or 26), PostgreSQL 16+, Redis 7+, S3-compatible bucket.
Works on Railway, AWS, DigitalOcean or similar.

## Steps
1. Set the variables in `.env.example`. Generate secrets; never reuse development values.
2. `npm ci && npm run build`
3. `npm run db:deploy` — run once per release, before starting the API.
4. Start: `npm start -w @persend/api`, `npm start -w @persend/worker`, `npm start -w @persend/web`.

## Required in production
`DATABASE_URL`, `JWT_SECRET`, `WEB_ORIGIN`, `SMTP_URL` or `RESEND_API_KEY` (startup fails without one), `API_INTERNAL_URL`
(read when the **web app is built**).

## Railway
One service each for web, api and worker from this repository (root directory `/`), plus PostgreSQL and Redis.

| Service | Build command | Start command |
|---|---|---|
| api | `npm run build:libs && npm run build -w @persend/api` | `npm start -w @persend/api` |
| worker | `npm run build:libs && npm run build -w @persend/worker` | `npm start -w @persend/worker` |
| web | `npm run build:libs && npm run build -w @persend/web` | `npm start -w @persend/web` |

- api: pre-deploy command `npm run db:deploy`, health check `/api/v1/health/ready`, a volume for uploads with
  `UPLOAD_DIR` pointing at it. Give it no public domain.
- All three: `NPM_CONFIG_INCLUDE=dev`, so the build tools are installed.
- api and worker: `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, mail settings.
- api: `API_PORT=4000`, `WEB_ORIGIN=https://<web domain>`, `ENCRYPTION_KEY`.
- web: `API_INTERNAL_URL=http://<api private domain>:4000`; it has the only public domain.
- SMTP works only on Railway's Pro plan and above; use `RESEND_API_KEY` otherwise.

## Testing without a mail domain
`REQUIRE_EMAIL_VERIFICATION=false` on the API lets people register and sign in with no confirmation email. Anyone
can then register with any address, including one that has a pending invitation. Turn it back on before launch and
delete the test accounts: they stay marked as confirmed. Invitations still appear on a new user's first screen;
password reset and other emails still need a working mail service.

## Client addresses
The web app must sit behind an HTTPS load balancer that **appends** to `X-Forwarded-For`, and the API must be
reachable only from the web app. `TRUST_PROXY_HOPS` defaults to 1 in production for that layout. If Next.js is
exposed directly, set it to 0, or visitors can fake their address.

## Live updates
The proxy or load balancer must pass WebSocket upgrades on `/socket.io`. Set `REDIS_URL` when running more than
one API instance, or people on different instances will not see each other's messages live. Multi-instance
fan-out has not yet been verified against a real Redis.

## Meetings
Set `LIVEKIT_URL` (a public `wss://` address), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, using LiveKit Cloud
(paid beyond its free allowance) or your own LiveKit server. A self-hosted server needs TLS, open UDP ports and
TURN for people behind strict firewalls; see LiveKit's deployment docs. Calls have only been verified on one
machine. Without the three variables the app offers no calls.

## Payments (Stripe)
1. In Stripe, create a product with a recurring price for each paid plan.
2. Add a webhook endpoint `https://<your site>/api/v1/webhooks/stripe` for `checkout.session.completed`,
   `customer.subscription.*` and `invoice.*`.
3. Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (test-mode keys outside production; live keys are refused there).
4. Turn on the customer portal in Stripe (payment methods and receipts).
5. In `/admin` → plans, paste each price ID and set the matching displayed price.

Locally, `stripe listen --forward-to localhost:4000/api/v1/webhooks/stripe` delivers notices. A plan is one flat
price per organization. This integration has not yet been run against a real Stripe account.

## Sign-in and integrations
- Set `ENCRYPTION_KEY` before anyone turns on two-factor or single sign-on. Changing it (or, without it,
  `JWT_SECRET`) makes stored authenticator, provider and webhook secrets unreadable.
- Platform administrators must have two-factor sign-in on in production.
- Single sign-on uses OpenID Connect. The redirect address is `https://<your site>/api/v1/auth/sso/callback`.
  SAML and user provisioning (SCIM) are not supported.
- Keep the server clock synchronised; authenticator codes depend on it.

## Native apps
- Push needs a Firebase project (free): download a service account key, keep it outside the repository and set
  `FCM_SERVICE_ACCOUNT_FILE` to its path. For iOS also upload an Apple push key in the Firebase console.
- `NATIVE_REDIRECT_URI` (default `persend://sso`) is where single sign-on returns to an app.
- The web proxy must pass `/socket.io` WebSocket upgrades from clients that send no `Origin`.

## Upload size
Any reverse proxy must accept request bodies of at least 11 MB (for example nginx `client_max_body_size 11m`).

## Uploads
Avatars and logos are stored on the API's local disk (`UPLOAD_DIR`). Use a persistent volume and a single API
instance until S3 storage arrives in Phase 3.

## Requirements
- HTTPS everywhere; web and API on the same site (the web app proxies `/api`).
- The database login used by the API must not be a superuser and needs `GRANT persend_app TO <login>`.
  Run migrations with a separate owner login that may create roles.
- With more than one API instance, the load balancer needs sticky sessions for Socket.IO.
- Backups with point-in-time recovery; test restores.
- Readiness probe: `GET /api/v1/health/ready`.
