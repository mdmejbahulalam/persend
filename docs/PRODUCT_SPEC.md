# PerSend — Product Requirements

## 1. Vision
A multi-tenant digital workplace where organizations communicate and collaborate in real time.
Professional corporate communication first; not a consumer or gaming product. Own brand, UX and architecture.

## 2. Users and roles
| Role | Needs |
|---|---|
| Organization Owner | Create the workspace, control billing, security, deletion |
| Organization Admin | Members, roles, settings, departments, channels |
| HR/Admin Manager | People directory, invitations, announcements, acknowledgements |
| Department Manager | Run a department: members, teams, targeted announcements |
| Team Lead | Run a team: members, channels, projects |
| Employee | Message, meet, share files, manage tasks |
| Guest | Restricted access to explicitly shared channels only |
| Platform Admin | (SaaS operator, not an org role) organizations, plans, billing, audit |

A user may belong to several organizations with a different role in each.

## 3. Scope by release
The browser app is the only client in the first release. APIs and real-time contracts must serve future
desktop and mobile clients unchanged. Phases and exit criteria: [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## 4. Functional requirements
Priority: P0 = MVP (Phases 1–2), P1 = Phases 3–4, P2 = Phases 5–7.

### Identity (P0)
Email/password registration, verification, login, logout, password reset, session list and revocation,
refresh-token rotation, login history. Profile: name, avatar, job title, department, employee ID, phone,
time zone, language, about, work location. Presence: Available, Busy, Do Not Disturb, Away, Offline,
with automatic idle and custom status text. Google/Microsoft OAuth (P1, needs credentials), TOTP 2FA (P1).

### Organizations (P0)
Onboarding: account → organization → details → logo → size → slug → departments → invitations → workspace.
Invitations by link and email. Seven default roles with configurable permissions. Strict tenant isolation.

### Messaging (P0)
Public, private, department, project, announcement and restricted channels; 1:1 and group DMs; rich text
(Tiptap); edit, delete, reply in thread, react, copy, save, pin, share, forward, report; threads with
follow/unfollow; delivery states (sending, sent, delivered, read); typing; presence; unread counts;
mentions. Enter-to-send configurable, Shift+Enter newline, Up edits last own message, Esc closes panels.

### Search, notifications, directory, files, saved, announcements (P1)
- Unified permission-filtered search with `from:`, `in:`, `after:`, `before:`, `has:file`, `has:link`.
- Activity center, per-conversation preferences, DND schedule, browser and email notifications.
- Employee directory, departments, teams.
- Private object storage with signed URLs, type/size validation, malware-scan hook, retention.
- Personal notes, bookmarks, reminders.
- Announcements: schedule, pin, expire, target org/department/team, require acknowledgement.

### Projects and tasks (P1)
Projects with members, managers, deadlines, priority, linked channels, files. Tasks with subtasks,
assignees, labels, comments, attachments, history. List, Kanban and calendar views.

### Meetings (P2)
Audio/video, screen share, scheduling, links, access control, chat via LiveKit behind a provider
interface. No call buttons are shown until the provider is configured. Recording is opt-in with consent.

### SaaS administration and billing (P2)
Platform console; configurable plans (Free, Starter, Business, Enterprise) with limits stored as data;
Stripe first behind a provider interface; verified, idempotent webhooks.

### Analytics (P2)
Aggregate organization metrics only. No per-person surveillance views (no "messages per employee"
leaderboards, no activity timelines of individuals).

### AI and integrations (future)
Provider interface; AI only sees what the requesting user may see; nothing leaves the platform without
organization opt-in. Integrations are shown as connected only when they are.

## 5. Public pages
Landing, Features, Pricing, About, Contact, Login, Register, Forgot/Reset password, Terms, Privacy.
Hero: "Your team's conversations. One connected workspace." CTAs "Start for Free" and
"Explore Features", with a real screenshot of the product. Terms and Privacy need legal review before launch.

## 6. Non-functional requirements
| Area | Target |
|---|---|
| Message send → delivered to online recipients | p95 < 500 ms |
| API read latency | p95 < 300 ms |
| Scale at launch | hundreds of concurrent users, thousands of organizations over time |
| Availability | 99.9% (production, post-launch) |
| Accessibility | WCAG 2.1 AA |
| Browsers | current Chrome, Edge, Firefox, Safari; responsive down to 360 px |

## 7. Out of scope for now
Native apps, federation, end-to-end encryption (conflicts with server search and retention), self-hosted
media servers.

## 8. Open commercial decisions (needed before Phase 6, not now)
Plan prices and limits, trial length, email provider, LiveKit Cloud vs self-hosted, hosting region.
