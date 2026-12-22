// One search over everything the caller may see. Each result type applies the same rule as its own screen.
import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Prisma, type Database, type TenantTransaction } from "@persend/database";
import { searchQuery, type SearchResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RateLimit } from "../common/guards.js";
import { Member, type Membership, Zod } from "../common/http.js";
import { messageInclude, MessagingService, person, personSelect, presentMessage } from "../messaging/messaging.service.js";
import { DATABASE } from "../tokens.js";
import { AnnouncementsService } from "./announcements.service.js";
import { fileInclude, FilesService } from "./files.service.js";
import { parseSearch } from "./search.parse.js";

@ApiTags("search")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/search")
export class SearchController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(AnnouncementsService) private readonly announcements: AnnouncementsService,
  ) {}

  @Get() @RateLimit(120, 60)
  search(@Member() member: Membership, @Query(new Zod(searchQuery)) query: z.output<typeof searchQuery>): Promise<SearchResponse> {
    const parsed = parseSearch(query.q);
    const { text, filtered } = parsed;
    return this.db.withTenant(member.organizationId, async (tx) => {
      const messages = await this.messages(tx, member, parsed);
      // Operators narrow messages; the other result types only make sense for plain words.
      if (filtered || !text) return { messages, people: [], channels: [], files: [], announcements: [], tasks: [] };
      const like = { contains: text, mode: "insensitive" as const };
      const people = member.permissions.has("member.view")
        ? await tx.organizationMember.findMany({
          where: { status: "ACTIVE", OR: [{ jobTitle: like }, { user: { email: like } }, { user: { profile: { is: { fullName: like } } } }] },
          select: { ...personSelect, jobTitle: true, user: { select: { email: true, profile: { select: { fullName: true, avatarKey: true } } } } }, take: 8,
        })
        : [];
      const channels = await tx.channel.findMany({
        where: {
          deletedAt: null,
          AND: [
            { OR: [{ name: like }, { description: like }] },
            { OR: [await this.messaging.discoverable(tx, member), { conversation: { conversationMembers: { some: { memberId: member.memberId } } } }] },
          ],
        },
        include: { conversation: { include: { conversationMembers: { where: { memberId: member.memberId } } } } }, take: 8,
      });
      const files = await tx.file.findMany({ where: { AND: [this.files.visibleTo(member), { name: like }] }, include: fileInclude, orderBy: { createdAt: "desc" }, take: 8 });
      const announcements = await tx.announcement.findMany({
        where: { AND: [await this.announcements.visibleTo(tx, member), { status: "PUBLISHED" }, { OR: [{ title: like }, { plainText: like }] }] },
        orderBy: { publishedAt: "desc" }, take: 8,
      });
      const tasks = await tx.task.findMany({
        where: {
          deletedAt: null, title: like,
          project: { deletedAt: null, ...(!member.permissions.has("project.manage") && { projectMembers: { some: { memberId: member.memberId } } }) },
        },
        include: { project: { select: { name: true } } }, orderBy: { updatedAt: "desc" }, take: 8,
      });
      return {
        messages,
        tasks: tasks.map((t) => ({ id: t.id, projectId: t.projectId, projectName: t.project.name, title: t.title, status: t.status })),
        people: people.map((p) => ({ ...person(p), email: p.user.email, jobTitle: p.jobTitle })),
        channels: channels.map((c) => ({ id: c.conversationId, name: c.name, description: c.description, joined: c.conversation.conversationMembers.length > 0 })),
        files: files.map((f) => this.files.present(member, f)),
        announcements: announcements.map((a) => ({ id: a.id, title: a.title, publishedAt: a.publishedAt?.toISOString() ?? null })),
      };
    });
  }

  private async messages(tx: TenantTransaction, member: Membership, q: ReturnType<typeof parseSearch>): Promise<SearchResponse["messages"]> {
    if (!q.terms && !q.filtered) return [];
    const conditions = [Prisma.sql`cm.member_id = ${member.memberId}::uuid`, Prisma.sql`m.deleted_at IS NULL`];
    // Words are reduced to letters and digits before being placed in the query syntax.
    if (q.terms) conditions.push(Prisma.sql`to_tsvector('simple', m.plain_text) @@ to_tsquery('simple', ${q.terms})`);
    if (q.from) conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM organization_members om JOIN user_profiles p ON p.user_id = om.user_id
      WHERE om.id = m.sender_id AND p.full_name ILIKE ${`%${q.from}%`})`);
    if (q.in) conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM channels c WHERE c.conversation_id = m.conversation_id AND c.name ILIKE ${q.in})`);
    if (q.after) conditions.push(Prisma.sql`m.created_at >= ${q.after}`);
    if (q.before) conditions.push(Prisma.sql`m.created_at < ${q.before}`);
    if (q.hasFile) conditions.push(Prisma.sql`m.has_attachment`);
    if (q.hasLink) conditions.push(Prisma.sql`m.has_link`);
    const found = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
      WHERE ${Prisma.join(conditions, " AND ")} ORDER BY m.created_at DESC LIMIT 30`;
    const rows = await tx.message.findMany({ where: { id: { in: found.map((f) => f.id) } }, include: messageInclude, orderBy: { createdAt: "desc" } });
    const conversations = await tx.conversation.findMany({
      where: { id: { in: rows.map((r) => r.conversationId) } },
      include: { channel: true, conversationMembers: { include: { member: { select: personSelect } } } },
    });
    const names = new Map(conversations.map((c) => [c.id, c.channel ? `#${c.channel.name}`
      : (c.title ?? c.conversationMembers.filter((m) => m.memberId !== member.memberId).map((m) => person(m.member).name).join(", ")) || "Notes to self"]));
    return rows.map((r) => ({ ...presentMessage(r), conversationName: names.get(r.conversationId)! }));
  }
}
