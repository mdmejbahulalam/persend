# Database Schema

PostgreSQL via Prisma. Definitive model: [`schema.prisma`](../../packages/database/prisma/schema.prisma);
constraints Prisma cannot express are in
[`tenant_security`](../../packages/database/prisma/migrations/20261222000100_tenant_security/migration.sql).

## Core relationships

```mermaid
erDiagram
  users ||--o{ organization_members : "joins as"
  organizations ||--o{ organization_members : has
  organization_members ||--o{ member_roles : holds
  roles ||--o{ member_roles : assigned
  roles ||--o{ role_permissions : grants
  organizations ||--o{ departments : has
  departments ||--o{ teams : contains
  organizations ||--o{ conversations : has
  conversations ||--o| channels : "is a (CHANNEL)"
  conversations ||--o{ conversation_members : includes
  organization_members ||--o{ conversation_members : participates
  conversations ||--o{ messages : holds
  messages ||--o{ messages : "thread replies"
  messages ||--o| message_threads : summarises
  messages ||--o{ message_reactions : has
  messages ||--o{ message_attachments : has
  files ||--o{ message_attachments : used
  projects ||--o{ tasks : has
  tasks ||--o{ tasks : subtasks
  organizations ||--o| subscriptions : has
  subscription_plans ||--o{ subscriptions : priced
```

## Table groups
| Group | Tables | Scope |
|---|---|---|
| Identity | users, user_profiles, user_settings, user_statuses, user_devices, user_sessions, refresh_tokens, verification_tokens, login_events, oauth_accounts | Global |
| Organizations and access | organizations, organization_settings, organization_domains, organization_members, organization_invitations, roles, permissions, role_permissions, member_roles | Tenant (permissions global) |
| Structure | departments, department_members, teams, team_members | Tenant |
| Messaging | conversations, channels, conversation_members, messages, message_threads, thread_participants, message_reactions, message_mentions, message_attachments, message_pins, message_reports | Tenant |
| Personal | saved_items, reminders, notifications, notification_preferences, notification_deliveries | Tenant |
| Files | files, file_versions, file_shares, file_permissions | Tenant |
| Announcements | announcements, announcement_targets, announcement_attachments, announcement_acknowledgements | Tenant |
| Work | projects, project_members, tasks, task_assignees, task_comments, task_attachments, task_labels, task_label_assignments, task_activities | Tenant |
| Meetings | meetings, meeting_participants, meeting_events | Tenant |
| Billing | subscription_plans, subscriptions, invoices, payments, usage_records, billing_events | Plans and provider events global |
| Platform | audit_logs, system_settings, support_tickets, integration_connections, api_keys, webhook_endpoints, webhook_deliveries, outbox_events | Mixed |

## Conventions
- UUIDv7 primary keys (time-ordered, index-friendly); `timestamptz`; snake_case in the database.
- Every tenant table has `organization_id`, row-level security, and composite foreign keys.
- People are referenced by `organization_members.id` inside a tenant, never by `users.id`.
- Members are never hard-deleted when they leave (`status = REMOVED`), so authorship survives.
- Soft delete (`deleted_at`) on organizations, users, departments, teams, projects, tasks, files,
  announcements and messages.

## Changes from the brief's entity list
| Brief | Here | Reason |
|---|---|---|
| channel_members, conversation_members | `conversation_members` only | One membership model for channels and DMs |
| message_reads | `conversation_members.last_read_seq` | A row per person per message grows without bound |
| message_bookmarks | `saved_items` | One store for saved messages, files, links and notes |
| user_statuses (presence) | Redis for live presence; table keeps the manual status | Presence is ephemeral |

Per-message "read by" lists are derived from `last_read_seq >= message.seq`.

## Deferred
Full-text search column and GIN index (Phase 3, with the search module). Demo seed data (Phase 1, once
accounts can be created with real password hashing).

## Changing the schema
`npm run db:migrate`. A new tenant table also needs RLS, its policy and grants in the same migration;
`protects every table that has organization_id` fails otherwise.
