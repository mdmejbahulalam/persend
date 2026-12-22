# Real-time Events

Socket.IO, path `/socket.io`, **WebSocket transport only**. Payload schemas: `packages/shared/src/realtime.ts`,
published as `GET /api/v1/events.json`.

## Connection
1. A browser needs the access cookie and an `Origin` equal to `WEB_ORIGIN`. A native app sends no `Origin` and
   passes `auth: { token }`; cookies are ignored without the web `Origin`.
2. The client emits `workspace:join { organizationId }`; the server verifies membership and replies with who is online.
3. The server assigns rooms (`session`, `user`, `org`, `member`, `conv`). Clients cannot name one.
4. Sign-out, session revocation, suspension and removal from a conversation take effect at once on the instance
   that handled them, and within 30 seconds on other instances.

## Envelope
`{ "id": "<event uuid>", "organizationId": "…", "at": "<ISO time>", "data": { } }`
Clients de-duplicate on `id`.

## Server → client
| Event | Sent to | Data |
|---|---|---|
| `message:created` | conversation | message |
| `message:updated` | conversation | message (edit, delete, reaction, pin, reply count) |
| `read:updated` / `delivery:updated` | direct and group: conversation; channels: yourself | `{conversationId, memberId, seq}` |
| `typing:changed` | conversation, except the sender | `{conversationId, memberId, typing}` |
| `presence:changed` | organization | `{memberId, presence}` (null = offline) |
| `notification:created` | the recipient | `{type, push, sound, conversationId}`; no content, refetch |
| `project:changed` | project members | `{projectId}`; refetch |
| `meeting:changed` | invited members and the linked conversation | `{meetingId}`; refetch |
| `conversation:changed` | conversation or affected people | `{conversationId}`; refetch |

## Client → server (acknowledged: `{ ok, error? }`)
| Event | Data | Notes |
|---|---|---|
| `workspace:join` | `{organizationId}` | |
| `typing:start` / `typing:stop` | `{conversationId}` | Never stored; receivers drop it after 6 s |
| `presence:heartbeat` | `{idle}` | Sent when idleness changes (10 minutes) |
| `delivery:ack` / `read:mark` | `{conversationId, seq}` | Only move forward |

At most 100 events per 10 seconds per connection. Messages are **sent over REST**, so validation, idempotency and
errors share one path.

## Reconnection
On reconnect the client refetches what it is showing. Delivery is at-least-once; ordering is by `seq`.

## Presence
Online means having a connection in the organization. A manual Busy, Do Not Disturb or Away status overrides it;
all connections idle shows Away. With `REDIS_URL`, events and presence span API instances.
