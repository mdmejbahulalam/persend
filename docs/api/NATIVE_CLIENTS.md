# Building a native app against PerSend

The definitions are generated from the code and served by every instance:
`GET /api/v1/openapi.json` (OpenAPI 3.1) and `GET /api/v1/events.json` (live events). Copies are in
`apps/api/contract/`. After changing the API run `npm run contracts`; a test fails if you forget.

## Sign in
- `POST /auth/token` `{ email, password, device: { platform: "ios"|"android"|"desktop", name? }, code? }`
  returns `accessToken` (15 minutes), `refreshToken` and `expiresIn`. `TWO_FACTOR_REQUIRED` means ask for `code`.
- Send `Authorization: Bearer <accessToken>`. No cookies, CSRF header or `Origin` is needed.
- `POST /auth/token/refresh { refreshToken }` gives a new pair. **Each refresh token works once**; refresh from one
  place at a time and store the new one before using it. Reusing an old one signs the device out.
  A 409 `REFRESH_IN_PROGRESS` means another refresh just ran: use its result.
- `POST /auth/token/revoke { refreshToken }` signs out.
- Keep tokens in the Keychain or Keystore.
- Registration, email confirmation and password reset stay on the website.

## Single sign-on
1. Make a random `verifier` (43–128 characters) and `challenge = base64url(SHA-256(verifier))`.
2. Open `/api/v1/auth/sso/start?email=…&app_challenge=<challenge>` in the system browser, not a web view.
3. The browser returns to `persend://sso?ticket=…` (`NATIVE_REDIRECT_URI`). If it lands on the website's
   sign-in page instead, sign-in failed; let the person close the browser and retry.
4. `POST /auth/sso/token { ticket, verifier, device, code? }` returns tokens. The ticket lasts 5 minutes.

## Live events
Connect Socket.IO with the WebSocket transport, path `/socket.io`, and `auth: { token: accessToken }`, then emit
`workspace:join`. Send no `Origin` header. After reconnecting, join again and reload what is on screen: events
missed while disconnected are not replayed.

## Push notifications
`PUT /me/device/push-token { pushToken }` with the Firebase Cloud Messaging token (`null` to stop).
`pushAvailable: false` means this server has no Firebase credentials. A push carries a short title and
`organizationId`, `type`, `entityType`, `entityId` — never message text. It is sent for a new notification when
the person has no live connection and is not in quiet hours. Signing out stops it.

## Compatibility
Within `/api/v1`, fields, routes and events are only added. Ignore fields and events you don't know, and treat an
unknown error `code` as a general failure. A breaking change goes to `/api/v2`.
