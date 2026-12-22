# Roadmap

A phase is done only when features work end to end, persist, are authorized and validated, handle
loading/error/empty states, pass tests, are documented, responsive and free of console errors.

## Phase 0 — Foundation
- [x] Product spec, architecture, tenancy, auth, API, real-time and design documents
- [x] Database schema, migrations, RLS and composite tenant constraints
- [x] Tenant isolation tests
- [x] Monorepo, shared packages, API skeleton with health checks, web shell, worker skeleton
- [x] Environment configuration, development setup without Docker, CI workflow
- [ ] Docker Compose run verified (file written; Docker is not installed on the development machine)
- [ ] Worker verified against a real Redis (same reason)

## Phase 1 — SaaS foundation
- [x] Register, verify, sign in and out, refresh rotation, password reset and change, sessions, login history
- [x] Email provider (console/outbox in development, SMTP in production)
- [x] Organizations, onboarding, invitations, workspace switching
- [x] Role-based access control, custom roles, member management, departments
- [x] Profile, status, organization settings, people directory
- [x] Workspace shell (sidebar, content, contextual panel; drawer on phones)
- [x] Public pages
- [x] End-to-end journey (Chromium, WebKit)
- [ ] Firefox run (CI; the browser does not start on the development machine)
- [ ] SMTP delivery verified with a real provider (none chosen)
- [ ] Legal review of Terms and Privacy

Moved out of Phase 1: Google and Microsoft sign-in (need OAuth credentials) and two-factor authentication
(Phase 7, or earlier on request). Teams are Phase 3.

## Phase 2 — Core messaging (MVP milestone)
- [x] Public, private, restricted, department and announcement channels; `general` for every organization
- [x] Direct and group messages
- [x] Composer (formatting, mentions, Enter to send, edit last with ↑), history, drafts kept while sending
- [x] Threads, reactions, pins, edit, delete
- [x] Unread and mention counts, typing, presence, delivery and read states
- [x] Live updates over WebSocket
- [ ] Verify fan-out across two API instances with a real Redis
- [x] Project channels (delivered in Phase 4)

Not yet built from the product spec: forward and report a message, follow/unfollow a thread, `@channel`/`@here`.
Saving messages arrives with saved items in Phase 3. Notifications (beyond in-app unread badges) are Phase 3.

## Phase 3 — Search, notifications, directory, departments, teams, files, saved items, announcements
- [x] Directory and departments (Phase 1), teams with leads
- [x] File upload, attachments, permission-checked download, delete
- [x] Saved messages, files, links and notes
- [x] Announcements: audience, schedule, expiry, pin, acknowledgement
- [x] Activity centre, per-conversation preferences, quiet hours, email and browser notifications
- [x] Permission-filtered search with `from:`, `in:`, `after:`, `before:`, `has:`
- [ ] S3-compatible storage with signed URLs (files are on local disk)
- [ ] Malware scanning, storage quotas, file versions and folders, explicit per-file permissions
- [ ] Reminders on saved items; Web Push when the app is closed; retrying failed email

## Phase 4 — Projects, tasks, Kanban, list, calendar
- [x] Projects with members, managers, priority, deadline, team, archive
- [x] Project channels whose membership follows the project
- [x] Tasks: subtasks, assignees, labels, comments, attachments, history
- [x] List, board (drag and drop or menu) and month calendar; My tasks
- [ ] Task dependencies, recurring tasks, timeline view, deadline reminders
- [ ] Rich text and @mentions in task descriptions and comments

## Phase 5 — Meetings (LiveKit)
- [x] Instant and scheduled meetings, invitations, meeting links, calls from channels and direct messages
- [x] Audio, video, screen sharing, device selection and in-call chat (not saved)
- [x] Host can remove people and end the meeting; lost access is applied to running calls
- [ ] Recording with consent, calendar invitations (.ics / email), reminders, ringing
- [ ] Hosted video server with TURN, verified across real networks

## Phase 6 — Platform admin, plans, billing (Stripe)
- [x] Platform console: overview, organizations, users, plans, invoices, support, system health and audit
- [x] Plans and limits as data (people, storage, projects, meetings), enforced by the server
- [x] Stripe checkout, plan change, cancel, portal, trials, invoices and signed, idempotent webhooks
- [ ] Run against a real Stripe test account
- [ ] Decide prices and limits (set in the console)
- [ ] API usage metrics, per-seat billing, payment reminder emails, support replies

## Phase 7 — Enterprise
- [x] Two-factor sign-in with recovery codes; organization sign-in requirements
- [x] Single sign-on (OpenID Connect) with DNS domain verification
- [x] Message and file retention; organization export
- [x] API keys, a read-only external API and signed webhooks
- [x] Security tests and a load test (`npm run test:perf`)
- [ ] Run single sign-on against a real identity provider
- [ ] SAML, SCIM provisioning, per-channel retention, legal hold, audit log screen for organizations
- [ ] Connectors for particular products (calendar, drive and so on)
- [ ] Independent penetration test; load test of live connections and on production hardware

## Phase 8 — Native client readiness: published API and event contracts
- [x] Token sign-in, device registration and single sign-on hand-back for apps
- [x] Push through Firebase (needs credentials; never run against Firebase)
- [x] Generated OpenAPI and event definitions, served by the API, with a test against drift
- [ ] Build the iOS, Android and desktop apps themselves
