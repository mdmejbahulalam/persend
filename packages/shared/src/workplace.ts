// Notifications, teams, files, saved items, announcements and search.
import { z } from "zod";
import type { MessageResponse, PersonRef, RichNode } from "./messaging.js";

export const NOTIFICATION_LEVELS = ["ALL", "MENTIONS", "NONE"] as const;
export type NotificationLevelName = (typeof NOTIFICATION_LEVELS)[number];
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

export const notificationPreferenceInput = z.strictObject({
  level: z.enum(NOTIFICATION_LEVELS),
  emailEnabled: z.boolean(),
  browserEnabled: z.boolean(),
  dndStart: clock.nullable(),
  dndEnd: clock.nullable(),
  dndTimeZone: z.string().max(64).nullable(),
}).refine((v) => (v.dndStart === null) === (v.dndEnd === null), { path: ["dndEnd"], message: "Set both a start and an end" });
export const conversationPreferenceInput = z.strictObject({
  level: z.enum(NOTIFICATION_LEVELS).nullable(),
  /** Minutes from now; null unmutes. */
  muteMinutes: z.number().int().min(1).max(60 * 24 * 365).nullable(),
});
export const markReadInput = z.strictObject({ ids: z.array(z.uuid()).max(100).optional() });

export const teamInput = z.strictObject({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(250).nullable().optional(),
  departmentId: z.uuid().nullable().optional(),
  leadId: z.uuid().nullable().optional(),
});
export const teamMembersInput = z.strictObject({ memberIds: z.array(z.uuid()).max(200) });

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export const saveItemInput = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("MESSAGE"), messageId: z.uuid() }),
  z.strictObject({ type: z.literal("FILE"), fileId: z.uuid() }),
  z.strictObject({ type: z.literal("LINK"), url: z.url({ protocol: /^https?$/ }).max(2000), title: z.string().trim().min(1).max(120) }),
  z.strictObject({ type: z.literal("NOTE"), title: z.string().trim().min(1).max(120), body: z.string().trim().max(5000) }),
]);

export const announcementInput = z.strictObject({
  title: z.string().trim().min(2).max(140),
  body: z.string().trim().min(1).max(8000),
  target: z.enum(["ORGANIZATION", "DEPARTMENT", "TEAM"]),
  targetId: z.uuid().nullable().optional(),
  publishAt: z.iso.datetime().nullable().optional(),
  expiresAt: z.iso.datetime().nullable().optional(),
  pinned: z.boolean().default(false),
  requiresAck: z.boolean().default(false),
});

export const searchQuery = z.object({ q: z.string().trim().min(1).max(200) });

export interface NotificationResponse {
  id: string;
  type: string;
  actor: PersonRef | null;
  /** Read at request time, so deleted or no-longer-visible content never shows. */
  preview: string | null;
  title: string;
  link: string;
  readAt: string | null;
  createdAt: string;
}
export interface NotificationPreferenceResponse {
  level: NotificationLevelName;
  emailEnabled: boolean;
  browserEnabled: boolean;
  dndStart: string | null;
  dndEnd: string | null;
  dndTimeZone: string | null;
}
export interface TeamResponse {
  id: string;
  name: string;
  description: string | null;
  department: { id: string; name: string } | null;
  lead: PersonRef | null;
  members: PersonRef[];
  canManage: boolean;
}
export interface FileResponse {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** True for raster images, which may be shown inline. */
  isImage: boolean;
  uploader: PersonRef;
  createdAt: string;
  canDelete: boolean;
}
export interface AttachmentResponse { id: string; name: string; sizeBytes: number; isImage: boolean; media?: "audio" | "video" }
export interface SavedItemResponse {
  id: string;
  type: "MESSAGE" | "FILE" | "LINK" | "NOTE";
  title: string;
  body: string | null;
  url: string | null;
  /** Null when the original is deleted or no longer visible to you. */
  message: MessageResponse | null;
  file: AttachmentResponse | null;
  createdAt: string;
}
export interface AnnouncementResponse {
  id: string;
  title: string;
  content: RichNode;
  author: PersonRef;
  target: string;
  status: "DRAFT" | "SCHEDULED" | "PUBLISHED" | "EXPIRED";
  publishAt: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
  pinned: boolean;
  requiresAck: boolean;
  acknowledged: boolean;
  /** For publishers only. */
  acknowledgedBy: PersonRef[] | null;
  canManage: boolean;
}
export interface SearchResponse {
  messages: (MessageResponse & { conversationName: string })[];
  people: (PersonRef & { email: string; jobTitle: string | null })[];
  channels: { id: string; name: string; description: string | null; joined: boolean }[];
  files: FileResponse[];
  announcements: { id: string; title: string; publishedAt: string | null }[];
  tasks: { id: string; projectId: string; projectName: string; title: string; status: string }[];
}
