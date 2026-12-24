// Contracts for drafts, scheduled messages, reminders, forwarding, polls, emoji,
// documents, workflows, incoming webhooks and directory provisioning.
import { z } from "zod";
import { document, richDocument, richPage, type RichNode } from "./messaging.js";

const future = z.iso.datetime().refine((v) => {
  const ahead = new Date(v).getTime() - Date.now();
  return ahead > 0 && ahead < 366 * 86_400_000;
}, "Choose a time in the next year");

export const draftInput = z.strictObject({ content: document(true).nullable(), threadRootId: z.uuid().nullable().optional() });
export interface DraftResponse {
  conversationId: string;
  threadRootId: string | null;
  content: RichNode;
  updatedAt: string;
}

export const scheduleMessageInput = z.strictObject({ content: richDocument, sendAt: future });
export interface ScheduledMessageResponse {
  id: string;
  conversationId: string;
  content: RichNode;
  sendAt: string;
  error: string | null;
}

export const reminderInput = z.strictObject({
  remindAt: future,
  messageId: z.uuid().optional(),
  conversationId: z.uuid().optional(),
  note: z.string().trim().max(200).optional(),
}).refine((v) => Boolean(v.messageId || v.conversationId), { path: ["messageId"], message: "Choose what to be reminded about" });
export interface ReminderResponse {
  id: string;
  messageId: string | null;
  note: string | null;
  preview: string | null;
  remindAt: string;
}

export const forwardInput = z.strictObject({
  conversationId: z.uuid(),
  comment: z.string().trim().max(1000).optional(),
  clientMessageId: z.uuid(),
});

export const pollInput = z.strictObject({
  clientMessageId: z.uuid(),
  question: z.string().trim().min(1).max(200),
  options: z.array(z.string().trim().min(1).max(80)).min(2).max(10),
  multiple: z.boolean().default(false),
});
export const pollVoteInput = z.strictObject({ option: z.number().int().min(0).max(9), on: z.boolean() });
export interface PollResponse {
  question: string;
  multiple: boolean;
  closed: boolean;
  options: { text: string; memberIds: string[] }[];
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string | null;
  site: string | null;
}

export const emojiName = z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,32}$/, "Use 2–32 letters, numbers, hyphens or underscores");
export interface CustomEmojiResponse {
  id: string;
  name: string;
  canDelete: boolean;
}

export const incomingWebhookInput = z.strictObject({ name: z.string().trim().min(1).max(40) });
export const incomingMessageInput = z.object({ text: z.string().trim().min(1).max(4000), username: z.string().trim().min(1).max(40).optional() });
export interface IncomingWebhookResponse {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export const documentInput = z.strictObject({ title: z.string().trim().min(1).max(120), conversationId: z.uuid().nullable().optional() });
export const documentUpdateInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  content: richPage,
  /** The version the edit started from; a newer one on the server is never overwritten. */
  version: z.number().int().positive(),
});
export interface DocumentSummary {
  id: string;
  title: string;
  conversationId: string | null;
  updatedAt: string;
  updatedBy: string;
}
export interface DocumentResponse extends DocumentSummary {
  content: RichNode;
  version: number;
  canEdit: boolean;
  canDelete: boolean;
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 09:30");
const zone = z.string().max(64).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");

export const workflowTrigger = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("manual"), conversationId: z.uuid(), fields: z.array(z.string().trim().min(1).max(40)).max(8).default([]) }),
  z.strictObject({ type: z.literal("member_joined"), conversationId: z.uuid() }),
  z.strictObject({ type: z.literal("reaction"), conversationId: z.uuid(), emoji: z.string().min(1).max(34) }),
  z.strictObject({ type: z.literal("schedule"), time: clock, days: z.array(z.number().int().min(0).max(6)).min(1).max(7), timeZone: zone }),
]);
export const workflowStep = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("post_message"), conversationId: z.uuid(), text: z.string().trim().min(1).max(2000) }),
  z.strictObject({ type: z.literal("direct_message"), text: z.string().trim().min(1).max(2000) }),
  z.strictObject({ type: z.literal("add_to_channel"), conversationId: z.uuid() }),
]);
export const workflowInput = z.strictObject({
  name: z.string().trim().min(1).max(60),
  trigger: workflowTrigger,
  steps: z.array(workflowStep).min(1).max(10),
  enabled: z.boolean().default(true),
}).refine((w) => w.trigger.type !== "schedule" || w.steps.every((s) => s.type === "post_message"), {
  path: ["steps"], message: "A scheduled workflow can only post messages: there is no person to write to or add",
});
export const workflowRunInput = z.strictObject({ values: z.record(z.string().max(40), z.string().trim().max(500)).default({}) });
export type WorkflowTrigger = z.output<typeof workflowTrigger>;
export type WorkflowStep = z.output<typeof workflowStep>;
export interface WorkflowResponse {
  id: string;
  name: string;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  enabled: boolean;
  lastRunAt: string | null;
  lastError: string | null;
}

export const memberExpiryInput = z.strictObject({ expiresAt: future.nullable() });

export const emojiForm = z.object({ name: emojiName });
export const documentsQuery = z.object({ conversationId: z.uuid().optional() });

/** SCIM bodies carry many attributes; only these are read. */
export const scimUser = z.object({
  userName: z.email().max(254).transform((v) => v.toLowerCase()),
  name: z.object({ formatted: z.string().optional(), givenName: z.string().optional(), familyName: z.string().optional() }).optional(),
  displayName: z.string().optional(),
  active: z.boolean().default(true),
});
export const scimPatch = z.object({ Operations: z.array(z.object({ op: z.string(), path: z.string().optional(), value: z.unknown() })).max(20) });
export const scimQuery = z.object({
  filter: z.string().max(300).optional(), startIndex: z.coerce.number().int().min(1).default(1), count: z.coerce.number().int().min(0).max(200).default(100),
});
