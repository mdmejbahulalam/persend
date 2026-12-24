# Changelog

## 0.11.0 — 2026-12-25 — collaboration features
### Added
- Emoji picker and custom emoji; @channel, @here and team mentions; forwarding; polls; link previews.
- Drafts, scheduled messages, reminders (the Later page) and slash commands.
- Snippets, audio and video clips.
- Status emoji with automatic clearing; a light, dark or follow-the-device choice.
- Documents, workflows and incoming webhooks.
- Guest access end dates and SCIM user provisioning.
### Changed
- Menus scroll when they are taller than the screen.
### Migration
- `20261229000000_collaboration_features`, `20261229000100_reminder_conversation`.

## 0.10.0

- The product is now **PerSend**, with a new logo (brand files in `apps/web/public/brand`).
- Renamed: packages (`@persend/*`), database and role, cookies (`ps_*`), API key prefix (`ps_`), webhook headers, app link scheme (`persend://`). Existing sessions are signed out.
- The sidebar no longer shows a scrollbar.
- A Windows desktop app (`desktop/`): tray icon, screen-share picker, opens at sign-in.
- The sign-in page passes anyone already signed in on to their workspace.
- Names and pictures lead to a profile page.
- Channel colours and pictures.
- Paste or drop images into a message, with a preview before sending.
- New messages animate into place.
- A sound for new notifications, with a switch per device on the Activity page.
- Pop-up windows have a close button.
- `REQUIRE_EMAIL_VERIFICATION=false` turns off sign-up confirmation for closed testing.
- Email can be sent over HTTPS with Resend (`RESEND_API_KEY`); deployment notes for Railway.

## 0.9.0 — 2026-12-22 — Phase 8: native client readiness
### Added
- Bearer-token sign-in, app single sign-on, device push tokens, Firebase push, generated API and event definitions.
### Changed
- Sockets accept a token and, for native apps, no `Origin`.

## 0.8.0 — 2026-12-22 — Phase 7: enterprise
### Added
- Two-factor sign-in, organization sign-in requirements, OpenID Connect single sign-on.
- Retention, organization export, API keys, external API, webhooks, load test.
### Migration
- `20261226000000_security`: recovery codes, single sign-on marker on sessions, webhook delivery payloads.

## 0.7.0 — 2026-12-22 — Phase 6: plans, billing and platform console
### Added
- Platform administration, configurable plans with limits, Stripe subscriptions, support requests.
### Migration
- `20261225000000_billing`: Stripe price IDs and trial days on plans, billing interval on subscriptions, the four plans.

## 0.6.0 — 2026-12-22 — Phase 5: meetings
### Added
- Meetings with audio, video and screen sharing through LiveKit; calls from conversations; invitations.

## 0.5.0 — 2026-12-22 — Phase 4: projects and tasks
### Added
- Projects, tasks, board, calendar, project channels; tasks and projects in notifications and search.

## 0.4.0 — 2026-12-22 — Phase 3: workplace
### Added
- Notifications and activity centre, teams, files and message attachments, saved items, announcements, search.
- Migration `20261224000000_search_indexes` (full-text index on messages).
### Fixed
- The web proxy truncated uploads over 10 MB including multipart framing.

## 0.3.0 — 2026-12-22 — Phase 2: core messaging
### Added
- Channels, direct and group messages, threads, reactions, pins, mentions, editing and deleting.
- Live delivery, typing, presence, unread counts, delivery and read states.
- A #general channel for every organization (migration `20261223000000_default_channels` adds it to existing ones).
### Security
- Server-side content allow-list; live access is withdrawn when membership or a session ends.

## 0.2.0 — 2026-12-22 — Phase 1: SaaS foundation
### Added
- Accounts: registration with verification, sessions with rotating refresh tokens, password reset and change.
- Organizations: onboarding, logo, invitations, workspace switching, roles and permissions, departments.
- Workspace app: home, people directory and profiles, workspace and account settings.
- Public site, demo data seed, end-to-end tests.
### Security
- CSRF protection, rate limits per IP and email, account lockout, audit entries for administrative changes.

## 0.1.0 — 2026-12-22 — Phase 0: foundation
### Added
- Product and engineering documentation.
- PostgreSQL schema with row-level security and composite tenant foreign keys.
- npm-workspaces monorepo: web, api, worker, shared, database, ui.
- Health endpoints, validated configuration, development database runner, Docker Compose, CI workflow.
