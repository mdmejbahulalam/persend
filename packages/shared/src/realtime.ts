// Event names and client payloads. See docs/api/REALTIME_EVENTS.md.
import { z } from "zod";
import type { MessageResponse, PresenceState } from "./messaging.js";

export const SERVER_EVENTS = [
  "message:created", "message:updated", "read:updated", "delivery:updated", "typing:changed",
  "presence:changed", "conversation:changed", "notification:created", "project:changed", "meeting:changed",
] as const;
export type ServerEvent = (typeof SERVER_EVENTS)[number];

export interface EventEnvelope<T> {
  id: string;
  organizationId: string;
  at: string;
  data: T;
}

const conversation = z.strictObject({ conversationId: z.uuid() });
const position = z.strictObject({ conversationId: z.uuid(), seq: z.number().int().nonnegative() });

export const clientEvents = {
  "workspace:join": z.strictObject({ organizationId: z.uuid() }),
  "typing:start": conversation,
  "typing:stop": conversation,
  "presence:heartbeat": z.strictObject({ idle: z.boolean() }),
  "delivery:ack": position,
  "read:mark": position,
} as const;
export type ClientEvent = keyof typeof clientEvents;

/** The `data` of each event the server sends. The server's emit calls are type-checked against this. */
export interface ServerEventPayloads {
  "message:created": MessageResponse;
  "message:updated": MessageResponse;
  "read:updated": { conversationId: string; memberId: string; seq: number };
  "delivery:updated": { conversationId: string; memberId: string; seq: number };
  "typing:changed": { conversationId: string; memberId: string; typing: boolean };
  "presence:changed": { memberId: string; presence: PresenceState | null };
  "conversation:changed": { conversationId: string };
  "notification:created": { type: string; push: boolean; sound: boolean; conversationId: string | null };
  "project:changed": { projectId: string };
  "meeting:changed": { meetingId: string };
}
