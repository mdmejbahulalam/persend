// Messaging contracts. Rich text is a restricted editor document, never HTML.
import { z } from "zod";
import type { LinkPreview, PollResponse } from "./collaboration.js";

export interface RichNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: RichNode[];
}

const BLOCKS = ["paragraph", "bulletList", "orderedList", "listItem", "codeBlock", "blockquote"];
const MARKS = ["bold", "italic", "strike", "code", "underline"];
/** Documents allow more shapes than messages do. */
const PAGE_BLOCKS = ["heading", "horizontalRule", "taskList", "taskItem"];
export const MAX_PAGE_LENGTH = 100_000;
/** Mentions of everyone in a conversation, or of everyone there who is online. */
export const BROADCAST_MENTIONS = ["channel", "here"] as const;
export const MAX_MESSAGE_LENGTH = 8000;
export const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** Rebuilds the document from an allow-list, so unknown node types and attributes are never stored. */
function clean(node: unknown, depth: number, budget: { nodes: number }, page = false): RichNode | null {
  if (typeof node !== "object" || node === null || depth > (page ? 12 : 8) || --budget.nodes < 0) return null;
  const { type, text, attrs, marks, content } = node as RichNode;
  if (type === "text") {
    if (typeof text !== "string" || !text) return null;
    const kept: NonNullable<RichNode["marks"]> = [];
    for (const mark of Array.isArray(marks) ? marks : []) {
      if (MARKS.includes(mark?.type)) kept.push({ type: mark.type });
      else if (mark?.type === "link" && typeof mark.attrs?.href === "string" && SAFE_LINK.test(mark.attrs.href)) {
        kept.push({ type: "link", attrs: { href: mark.attrs.href } });
      } else return null;
    }
    return { type, text, ...(kept.length && { marks: kept }) };
  }
  if (type === "hardBreak") return { type };
  if (type === "mention") {
    const id = attrs?.id;
    const known = typeof id === "string" && (z.uuid().safeParse(id).success || (BROADCAST_MENTIONS as readonly string[]).includes(id));
    return known ? { type, attrs: { id, label: String(attrs?.label ?? "").slice(0, 120) } } : null;
  }
  if (type !== "doc" && !BLOCKS.includes(type) && !(page && PAGE_BLOCKS.includes(type))) return null;
  const children = (Array.isArray(content) ? content : []).map((c) => clean(c, depth + 1, budget, page));
  if (children.includes(null)) return null;
  const kept = type === "heading" ? { level: [1, 2, 3].includes(Number(attrs?.level)) ? Number(attrs?.level) : 2 }
    : type === "taskItem" ? { checked: attrs?.checked === true } : undefined;
  return { type, ...(kept && { attrs: kept }), ...(children.length && { content: children as RichNode[] }) };
}

/** Readable text of a document, used for previews, search and length limits. */
export function plainText(node: RichNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "mention") return `@${String(node.attrs?.label ?? "")}`;
  if (node.type === "hardBreak") return "\n";
  const block = ["doc", "bulletList", "orderedList", "blockquote", "taskList"].includes(node.type);
  return (node.content ?? []).map(plainText).join(block ? "\n" : "");
}

export const document = (allowEmpty: boolean, page = false) => z.unknown().transform((value, context): RichNode => {
  const doc = clean(value, 0, { nodes: page ? 10_000 : 2000 }, page);
  const limit = page ? MAX_PAGE_LENGTH : MAX_MESSAGE_LENGTH;
  const length = doc?.type === "doc" ? plainText(doc).trim().length : -1;
  if (!doc || length < 0) context.addIssue({ code: "custom", message: "Unsupported message content" });
  else if (length === 0 && !allowEmpty) context.addIssue({ code: "custom", message: "Write a message first" });
  else if (length > limit) context.addIssue({ code: "custom", message: `Keep it under ${limit} characters` });
  return doc as RichNode;
});
export const richDocument = document(false);
export const richPage = document(true, true);

export const CHANNEL_TYPES = ["PUBLIC", "PRIVATE", "ANNOUNCEMENT", "DEPARTMENT", "RESTRICTED"] as const;
export type ChannelKind = (typeof CHANNEL_TYPES)[number];
export const channelName = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, "Use 2–40 letters, numbers, hyphens or underscores");
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const createChannelInput = z.strictObject({
  name: channelName,
  type: z.enum(CHANNEL_TYPES).default("PUBLIC"),
  description: optionalText(250),
  departmentId: z.uuid().nullable().optional(),
});
export const CHANNEL_COLORS = ["red", "orange", "green", "teal", "blue", "violet", "pink"] as const;
export type ChannelColor = (typeof CHANNEL_COLORS)[number];
export const updateConversationInput = z.strictObject({
  color: z.enum(CHANNEL_COLORS).nullable().optional(),
  name: channelName.optional(),
  title: optionalText(80),
  topic: optionalText(120),
  description: optionalText(250),
  archived: z.boolean().optional(),
});
export const directInput = z.strictObject({ memberIds: z.array(z.uuid()).min(1).max(8) });
export const addMembersInput = z.strictObject({ memberIds: z.array(z.uuid()).min(1).max(50) });
export const sendMessageInput = z.strictObject({
  clientMessageId: z.uuid(),
  content: document(true),
  threadRootId: z.uuid().nullable().optional(),
  fileIds: z.array(z.uuid()).max(10).optional(),
}).refine((v) => Boolean(v.fileIds?.length) || plainText(v.content ?? { type: "doc" }).trim().length > 0, { path: ["content"], message: "Write a message or attach a file" });
export const editMessageInput = z.strictObject({ content: richDocument });
const unicodeEmoji = z.string().max(16).regex(/^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️)+$/u).regex(/\p{Extended_Pictographic}|\p{Regional_Indicator}/u);
/** A standard emoji, or the :name: of one the organization added. */
export const emojiValue = z.union([unicodeEmoji, z.string().regex(/^:[a-z0-9_-]{2,32}:$/)], { error: "Choose an emoji" });
export const reactionInput = z.strictObject({
  emoji: emojiValue,
  on: z.boolean(),
});
export const pinInput = z.strictObject({ on: z.boolean() });
export const messagesQuery = z.object({
  beforeSeq: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export interface AttachmentRef {
  id: string;
  name: string;
  sizeBytes: number;
  isImage: boolean;
  /** Set when the file can be played in place. */
  media?: "audio" | "video";
}
export interface PersonRef { id: string; name: string; hasAvatar: boolean }
export interface MessageResponse {
  id: string;
  conversationId: string;
  seq: number;
  sender: PersonRef;
  clientMessageId: string;
  /** Null once deleted. */
  content: RichNode | null;
  threadRootId: string | null;
  replyCount: number;
  lastReplyAt: string | null;
  reactions: { emoji: string; memberIds: string[] }[];
  pinned: boolean;
  attachments: AttachmentRef[];
  /** Set when a webhook or workflow posted this rather than the person named as sender. */
  botName: string | null;
  linkPreviews: LinkPreview[];
  poll: PollResponse | null;
  forwardedFrom: { sender: string; conversation: string | null } | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}
export interface ConversationResponse {
  id: string;
  type: "CHANNEL" | "DIRECT" | "GROUP";
  name: string;
  channel: { type: ChannelKind | "PROJECT"; description: string | null; topic: string | null; isDefault: boolean; archived: boolean; color: ChannelColor | null } | null;
  /** Changes whenever the picture does; null without one. */
  picture: string | null;
  /** The other people, for direct and group conversations. */
  people: PersonRef[];
  joined: boolean;
  memberCount: number;
  canPost: boolean;
  canManage: boolean;
  unreadCount: number;
  mentionCount: number;
  lastSeq: number;
  lastReadSeq: number;
  lastMessageAt: string | null;
}
export interface ParticipantResponse extends PersonRef {
  role: "MANAGER" | "MEMBER" | "READONLY";
  lastReadSeq: number;
  lastDeliveredSeq: number;
}
export type ConversationDetail = ConversationResponse & { participants: ParticipantResponse[] };

export type PresenceState = "AVAILABLE" | "BUSY" | "DND" | "AWAY";
