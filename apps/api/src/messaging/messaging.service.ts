// Who may see and change a conversation, and how rows become responses. Every messaging route goes through here.
import { Inject, Injectable } from "@nestjs/common";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import { type ConversationResponse, type MessageResponse, plainText, type RichNode, type ChannelColor } from "@persend/shared";
import { fail, type Membership } from "../common/http.js";
import { DATABASE } from "../tokens.js";
import { DEFAULT_CHANNEL } from "./channels.js";

export const personSelect = { id: true, user: { select: { profile: { select: { fullName: true, avatarKey: true } } } } } as const;
type PersonRow = { id: string; user: { profile: { fullName: string; avatarKey: string | null } | null } };
export const person = (m: PersonRow) => ({ id: m.id, name: m.user.profile?.fullName ?? "Unknown", hasAvatar: Boolean(m.user.profile?.avatarKey) });

/** Raster images are identified from their bytes at upload, so they are safe to show inline. */
export const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
export const attachment = (f: { id: string; name: string; mimeType: string; sizeBytes: bigint }) =>
  ({ id: f.id, name: f.name, sizeBytes: Number(f.sizeBytes), isImage: IMAGE_TYPES.has(f.mimeType) });

export const messageInclude = {
  sender: { select: personSelect },
  messageReactions: { orderBy: { createdAt: "asc" } },
  messagePins: true,
  messageAttachments: { include: { file: true }, orderBy: { position: "asc" } },
  messageThread: true,
} satisfies Prisma.MessageInclude;
type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

export function presentMessage(m: MessageRow): MessageResponse {
  const reactions = new Map<string, string[]>();
  for (const r of m.messageReactions) reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.memberId]);
  const deleted = m.deletedAt !== null;
  return {
    id: m.id, conversationId: m.conversationId, seq: Number(m.seq), sender: person(m.sender), clientMessageId: m.clientMessageId,
    content: deleted ? null : (m.content as unknown as RichNode),
    threadRootId: m.threadRootId,
    replyCount: m.messageThread?.replyCount ?? 0,
    lastReplyAt: m.messageThread?.lastReplyAt?.toISOString() ?? null,
    reactions: deleted ? [] : [...reactions].map(([emoji, memberIds]) => ({ emoji, memberIds })),
    pinned: m.messagePins.length > 0,
    attachments: deleted ? [] : m.messageAttachments.filter((a) => !a.file.deletedAt).map((a) => attachment(a.file)),
    editedAt: m.editedAt?.toISOString() ?? null,
    deletedAt: m.deletedAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

const conversationInclude = (memberId: string) => ({
  channel: true,
  conversationMembers: { where: { memberId } },
  _count: { select: { conversationMembers: true } },
}) satisfies Prisma.ConversationInclude;
export type ConversationRow = Prisma.ConversationGetPayload<{ include: ReturnType<typeof conversationInclude> }>;

@Injectable()
export class MessagingService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  private async departmentsOf(tx: TenantTransaction, memberId: string) {
    return (await tx.departmentMember.findMany({ where: { memberId } })).map((d) => d.departmentId);
  }

  /** Channels this person could join without being added. */
  async discoverable(tx: TenantTransaction, member: Membership): Promise<Prisma.ChannelWhereInput> {
    const departments = await this.departmentsOf(tx, member.memberId);
    return {
      deletedAt: null,
      OR: [
        ...(member.permissions.has("channel.join")
          ? [{ type: { in: ["PUBLIC" as const, "ANNOUNCEMENT" as const] } }, { type: "DEPARTMENT" as const, departmentId: { in: departments } }]
          : []),
        { id: { in: [] } },
      ],
    };
  }

  /** Loads a conversation the caller is in (or, with `joinable`, could join). Anything else is a 404. */
  async access(tx: TenantTransaction, member: Membership, conversationId: string, options: { joinable?: boolean } = {}) {
    const row = await tx.conversation.findUnique({ where: { id: conversationId }, include: conversationInclude(member.memberId) });
    const missing: () => never = () => fail(404, "NOT_FOUND", "Conversation not found");
    if (!row || row.channel?.deletedAt) missing();
    if (!row.conversationMembers[0]) {
      const open = options.joinable && row.channel
        && (await tx.channel.count({ where: { AND: [await this.discoverable(tx, member), { id: row.channel.id }] } })) > 0;
      if (!open) missing();
    }
    return row;
  }

  rights(member: Membership, row: ConversationRow) {
    const mine = row.conversationMembers[0];
    const channel = row.channel;
    const archived = Boolean(channel?.archivedAt);
    const manager = mine?.role === "MANAGER";
    return {
      canPost: Boolean(mine) && !archived && mine!.role !== "READONLY" && member.permissions.has("message.send")
        && (channel?.type !== "ANNOUNCEMENT" || manager || member.permissions.has("announcement.publish")),
      canManage: Boolean(channel) && (manager || member.permissions.has("channel.manage")),
    };
  }

  async present(tx: TenantTransaction, member: Membership, rows: ConversationRow[]): Promise<ConversationResponse[]> {
    const ids = rows.map((r) => r.id);
    const counts = ids.length ? await tx.$queryRaw<{ id: string; unread: bigint; mentions: bigint }[]>`
      SELECT cm.conversation_id AS id,
             count(DISTINCT m.id) FILTER (WHERE m.thread_root_id IS NULL) AS unread,
             count(DISTINCT mm.id) AS mentions
      FROM conversation_members cm
      JOIN messages m ON m.conversation_id = cm.conversation_id AND m.seq > cm.last_read_seq
                     AND m.deleted_at IS NULL AND m.sender_id <> cm.member_id
      LEFT JOIN message_mentions mm ON mm.message_id = m.id AND mm.member_id = cm.member_id
      WHERE cm.member_id = ${member.memberId}::uuid
      GROUP BY cm.conversation_id` : [];
    const unread = new Map(counts.map((c) => [c.id, c]));
    const others = await tx.conversationMember.findMany({
      where: { conversationId: { in: rows.filter((r) => r.type !== "CHANNEL").map((r) => r.id) } },
      include: { member: { select: personSelect } },
    });

    return rows.map((row) => {
      const all = others.filter((o) => o.conversationId === row.id);
      const people = all.filter((o) => o.memberId !== member.memberId).map((o) => person(o.member));
      const self = all.find((o) => o.memberId === member.memberId);
      const name = row.channel?.name ?? row.title ?? (people.length ? people.map((p) => p.name).join(", ") : self ? `${person(self.member).name} (you)` : "Conversation");
      const mine = row.conversationMembers[0];
      return {
        id: row.id, type: row.type, name,
        channel: row.channel && {
          type: row.channel.type, description: row.channel.description, topic: row.channel.topic,
          isDefault: row.channel.name === DEFAULT_CHANNEL, archived: row.channel.archivedAt !== null,
          color: row.channel.color as ChannelColor | null,
        },
        picture: row.avatarKey ? row.avatarKey.slice(row.avatarKey.lastIndexOf("/") + 1) : null,
        people,
        joined: Boolean(mine),
        memberCount: row._count.conversationMembers,
        ...this.rights(member, row),
        unreadCount: Number(unread.get(row.id)?.unread ?? 0),
        mentionCount: Number(unread.get(row.id)?.mentions ?? 0),
        lastSeq: Number(row.lastSeq),
        lastReadSeq: Number(mine?.lastReadSeq ?? 0),
        lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
      };
    });
  }

  async one(tx: TenantTransaction, member: Membership, conversationId: string) {
    const row = await this.access(tx, member, conversationId, { joinable: true });
    return (await this.present(tx, member, [row]))[0]!;
  }

  list(member: Membership, where: Prisma.ConversationWhereInput) {
    return this.db.withTenant(member.organizationId, async (tx) => {
      const rows = await tx.conversation.findMany({
        where, include: conversationInclude(member.memberId), orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }], take: 500,
      });
      return this.present(tx, member, rows);
    });
  }

  /** Active organization members among the ids given; anything else is rejected. */
  async activeMembers(tx: TenantTransaction, memberIds: string[]) {
    const unique = [...new Set(memberIds)];
    const found = await tx.organizationMember.findMany({ where: { id: { in: unique }, status: "ACTIVE" }, select: { id: true } });
    if (found.length !== unique.length) fail(404, "NOT_FOUND", "Person not found");
    return unique;
  }

  /**
   * Replaces mention labels with real names, so a mention cannot claim to be someone else,
   * and returns which conversation members were mentioned.
   */
  async resolveContent(tx: TenantTransaction, conversationId: string, doc: RichNode) {
    const nodes: RichNode[] = [];
    const walk = (node: RichNode) => (node.type === "mention" ? void nodes.push(node) : node.content?.forEach(walk));
    walk(doc);
    const ids = [...new Set(nodes.map((n) => String(n.attrs!.id)))];
    const members = ids.length ? await tx.organizationMember.findMany({ where: { id: { in: ids } }, select: personSelect }) : [];
    const names = new Map(members.map((m) => [m.id, person(m).name]));
    for (const node of nodes) {
      const name = names.get(String(node.attrs!.id));
      if (name) node.attrs!.label = name;
      else Object.assign(node, { type: "text", text: `@${String(node.attrs!.label)}`, attrs: undefined });
    }
    const present = ids.length ? await tx.conversationMember.findMany({ where: { conversationId, memberId: { in: ids } } }) : [];
    const text = plainText(doc).trim();
    return { content: doc, text, hasLink: /https?:\/\//i.test(text), mentioned: present.map((p) => p.memberId) };
  }
}
