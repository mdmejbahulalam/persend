// Meetings. Media goes through LiveKit; this decides who may be there.
import { z } from "zod";
import type { PersonRef } from "./messaging.js";

const when = z.iso.datetime().nullable().optional();
export const createMeetingInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  scheduledStart: when,
  scheduledEnd: when,
  conversationId: z.uuid().nullable().optional(),
  memberIds: z.array(z.uuid()).max(100).default([]),
}).refine((v) => !v.scheduledEnd || (v.scheduledStart != null && v.scheduledEnd > v.scheduledStart), { path: ["scheduledEnd"], message: "It must end after it starts" });
export const meetingInviteInput = z.strictObject({ memberIds: z.array(z.uuid()).min(1).max(100) });

export type MeetingStatusName = "SCHEDULED" | "LIVE" | "ENDED" | "CANCELLED";
export interface MeetingResponse {
  id: string;
  title: string;
  status: MeetingStatusName;
  host: PersonRef;
  conversationId: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  startedAt: string | null;
  endedAt: string | null;
  participants: (PersonRef & { joined: boolean })[];
  isHost: boolean;
}
/** `available` is false until a video server is configured; nothing to start a call with is shown then. */
export interface MeetingList { available: boolean; data: MeetingResponse[] }
export interface MeetingTicket { url: string; token: string }
