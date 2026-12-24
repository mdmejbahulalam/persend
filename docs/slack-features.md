# Slack features, compared with PerSend

Collected 25 December 2026. Slack's side comes from general product knowledge and its public release pages, so check [slack.com/releases](https://slack.com/releases) for plan limits and the newest items. The PerSend column was updated after the collaboration features of version 0.11.0 were built. Notes say where something has not been tried for real.

**Key:** ✅ has it · 🟡 partly · ❌ missing

## Messaging

| Slack feature | PerSend | Note |
|---|---|---|
| Public and private channels | ✅ | |
| Direct and group messages | ✅ | |
| Threads | ✅ | |
| Edit and delete messages | ✅ | |
| Rich text: lists, quotes, code blocks | ✅ | |
| Emoji reactions | ✅ | Full picker with search |
| Custom emoji | ✅ | Added under Workspace settings |
| @mention a person | ✅ | |
| @channel, @here, user groups | ✅ | Teams act as user groups |
| Pin messages | ✅ | |
| Save for later | ✅ | |
| Reminders on messages | ✅ | Also `/remind` |
| Schedule send | ✅ | Text messages, without attachments |
| Saved drafts | ✅ | Follow you between devices |
| Forward or share a message | ✅ |  |
| Link previews | 🟡 | Built and tested with a stand-in page, not against live sites |
| Typing indicator and presence | ✅ | |
| Read and delivery receipts | ✅ | Direct and group chats. Slack itself does not offer these |
| Channel topic, members, archive | ✅ | |
| Channel colour and picture | ✅ | Goes beyond Slack |
| Slash commands | ✅ | A fixed set; no custom commands |

## Files and search

| Slack feature | PerSend | Note |
|---|---|---|
| File upload and image paste | ✅ | |
| File library | ✅ | |
| Search with filters (from:, in:, before:, has:) | ✅ | |
| Code snippets | ✅ |  |
| Audio and video clips | 🟡 | Up to 2 minutes. Recording has not been tried with a real microphone or camera |

## Calls

| Slack feature | PerSend | Note |
|---|---|---|
| Huddles (quick audio or video) | 🟡 | Calls and scheduled meetings. A live call has not been tested yet |
| Screen sharing | 🟡 | Built in, not tested in a live call |
| Huddle notes and transcripts | ❌ | |

## Notifications and status

| Slack feature | PerSend | Note |
|---|---|---|
| Per-conversation level and mute | ✅ | |
| Do not disturb hours | ✅ | |
| Activity feed | ✅ | |
| Email notifications | 🟡 | Email is on a test sender until a domain is bought |
| Desktop notifications | ✅ | |
| Custom status text | ✅ | |
| Status emoji and auto-clear | ✅ | Emoji shows in your sidebar and on profiles, not beside names in messages |
| Mobile push | ❌ | Server support exists, but there is no mobile app |

## Work tools

| Slack feature | PerSend | Note |
|---|---|---|
| Lists (task tracking) | ✅ | Projects and tasks |
| Canvas (shared documents) | 🟡 | Headings, lists and checklists. One person edits at a time; no live co-editing |
| Workflow Builder | 🟡 | Button, join, reaction and timed triggers; three kinds of step |
| Forms and polls | ✅ | Polls, and workflow forms |
| Announcements | ✅ | With acknowledgement. Goes beyond Slack |
| Teams and departments | ✅ | |

## Integrations

| Slack feature | PerSend | Note |
|---|---|---|
| API keys and webhooks | ✅ | Outgoing and incoming webhooks, read-only API |
| Incoming webhooks (post into a channel) | ✅ | Added in a channel's details |
| App directory (Google Drive, GitHub and others) | ❌ | |
| Bots | 🟡 | Programs can post through webhooks; they cannot read or reply |
| Slack Connect (channels shared between companies) | ❌ | Not built: it would cross the wall that keeps organizations' data apart |

## Administration and security

| Slack feature | PerSend | Note |
|---|---|---|
| Roles and permissions | ✅ | |
| Guest accounts | ✅ | Guest role with an end date for access |
| Two-factor sign-in and SSO | ✅ | SSO not tested with a real identity provider |
| Audit log | ✅ | |
| Data retention and export | ✅ | |
| SCIM user provisioning | 🟡 | Users only. Not tried with a real identity provider |
| Billing and plans | 🟡 | Needs payment provider keys |

## AI

| Slack feature | PerSend | Note |
|---|---|---|
| Slackbot assistant | ❌ | |
| Channel and thread summaries, recaps | ❌ | |
| AI search answers | ❌ | |
| Translation | ❌ | |
| AI agents | ❌ | |

AI features would add a running cost per use.

## Apps

| Slack feature | PerSend | Note |
|---|---|---|
| Web | ✅ | |
| Windows | ✅ | Unsigned installer |
| Mac and Linux | ❌ | |
| iOS and Android | ❌ | |
| Dark mode and themes | ✅ | Device setting, light or dark |

## Still missing

- **AI features, huddle transcripts and translation:** need a paid AI service.
- **App directory:** each app (Google Drive, GitHub and others) needs an account registered with its maker.
- **Shared channels between organizations:** needs a decision about tenant isolation first.
- **Mac, Linux, iOS and Android apps.**
