// A meeting is for its host, the people invited, and members of the conversation it belongs to.
import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import type { Database, Prisma, TenantTransaction } from "@persend/database";
import type { MeetingResponse } from "@persend/shared";
import { fail, type Membership } from "../common/http.js";
import { person, personSelect } from "../messaging/messaging.service.js";
import type { MeetingProvider } from "../providers/meetings.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE, MEETINGS } from "../tokens.js";

export const meetingInclude = {
  host: { select: personSelect },
  meetingParticipants: { include: { member: { select: personSelect } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.MeetingInclude;
type MeetingRow = Prisma.MeetingGetPayload<{ include: typeof meetingInclude }>;

// A participant row's role: only "invited" grants access by itself. "attendee" records someone who is there
// because of the conversation, so losing the conversation loses the meeting.
export const INVITED = "participant";
export const ATTENDEE = "attendee";
export const REMOVED = "removed";
const EMPTY_AFTER_MS = 5 * 60_000;

/** Everyone with access, whether or not they are active; callers check that separately. */
const access = (memberId: string): Prisma.MeetingWhereInput => ({
  AND: [
    { meetingParticipants: { none: { memberId, role: REMOVED } } },
    { OR: [
      { hostId: memberId },
      { meetingParticipants: { some: { memberId, role: INVITED } } },
      { conversation: { conversationMembers: { some: { memberId } } } },
    ] },
  ],
});

@Injectable()
export class MeetingsService implements OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger("Meetings");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MEETINGS) readonly provider: MeetingProvider | null,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  start() {
    if (this.provider) this.timer = setInterval(() => void this.sweep(), 30_000).unref();
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  visibleTo = (member: Membership) => access(member.memberId);
  room = (meeting: { organizationId: string; id: string }) => `${meeting.organizationId}:${meeting.id}`;

  configured() {
    if (!this.provider) fail(503, "MEETINGS_UNAVAILABLE", "Meetings are not set up on this server");
    return this.provider;
  }

  present(member: Membership, m: MeetingRow): MeetingResponse {
    return {
      id: m.id, title: m.title, status: m.status, host: person(m.host), conversationId: m.conversationId,
      scheduledStart: m.scheduledStart?.toISOString() ?? null, scheduledEnd: m.scheduledEnd?.toISOString() ?? null,
      startedAt: m.startedAt?.toISOString() ?? null, endedAt: m.endedAt?.toISOString() ?? null,
      participants: m.meetingParticipants.filter((p) => p.role !== REMOVED)
        .map((p) => ({ ...person(p.member), joined: m.status === "LIVE" && p.joinedAt !== null && p.leftAt === null })),
      isHost: m.hostId === member.memberId,
    };
  }

  async load(tx: TenantTransaction, member: Membership, meetingId: string) {
    const meeting = await tx.meeting.findFirst({ where: { AND: [{ id: meetingId }, this.visibleTo(member)] }, include: meetingInclude });
    if (!meeting) fail(404, "NOT_FOUND", "Meeting not found");
    return meeting;
  }

  async changed(organizationId: string, meeting: { id: string; conversationId: string | null; meetingParticipants: { memberId: string }[] }) {
    for (const { memberId } of meeting.meetingParticipants) this.realtime.toMember(organizationId, memberId, "meeting:changed", { meetingId: meeting.id });
    if (meeting.conversationId) this.realtime.toConversation(organizationId, meeting.conversationId, "meeting:changed", { meetingId: meeting.id });
  }

  async finish(organizationId: string, meetingId: string, status: "ENDED" | "CANCELLED") {
    const meeting = await this.db.withTenant(organizationId, async (tx) => {
      const now = new Date();
      await tx.meeting.updateMany({ where: { id: meetingId, status: { in: ["SCHEDULED", "LIVE"] } }, data: { status, endedAt: now } });
      await tx.meetingParticipant.updateMany({ where: { meetingId, joinedAt: { not: null }, leftAt: null }, data: { leftAt: now } });
      await tx.meetingEvent.create({ data: { organizationId, meetingId, type: status.toLowerCase() } });
      return tx.meeting.findUniqueOrThrow({ where: { id: meetingId }, include: meetingInclude });
    });
    await this.provider?.close(this.room(meeting)).catch((e: Error) => this.logger.error(`could not close a room: ${e.message}`));
    await this.changed(organizationId, meeting);
  }

  /**
   * A pass already handed out cannot be taken back, so people who have lost access are put out of the room.
   * Runs straight after access changes and every 30 seconds; also ends meetings everyone has left.
   */
  async sweep(organizationId?: string) {
    const provider = this.provider;
    if (!provider) return;
    try {
      const live = await this.db.platform.meeting.findMany({
        where: { status: "LIVE", ...(organizationId && { organizationId }) }, select: { id: true, organizationId: true, scheduledStart: true, scheduledEnd: true }, take: 500,
      });
      for (const meeting of live) await this.check(provider, meeting).catch((e: Error) => this.logger.error(`could not check a meeting: ${e.message}`));
    } catch (error) {
      this.logger.error(`could not check live meetings: ${(error as Error).message}`);
    }
  }

  private async check(provider: MeetingProvider, meeting: { id: string; organizationId: string; scheduledStart: Date | null; scheduledEnd: Date | null }) {
        const room = this.room(meeting);
        const present = await provider.participants(room);
        if (!present.length) {
          const recent = await this.db.withTenant(meeting.organizationId, (tx) =>
            tx.meetingEvent.count({ where: { meetingId: meeting.id, createdAt: { gt: new Date(Date.now() - EMPTY_AFTER_MS) } } }));
          if (recent) return;
          // Someone looked in early: a meeting whose time has not passed goes back to being scheduled.
          const until = meeting.scheduledEnd ?? (meeting.scheduledStart && new Date(meeting.scheduledStart.getTime() + 3_600_000));
          if (until && until > new Date()) {
            await this.db.withTenant(meeting.organizationId, (tx) => tx.meeting.update({ where: { id: meeting.id }, data: { status: "SCHEDULED", startedAt: null } }));
          } else await this.finish(meeting.organizationId, meeting.id, "ENDED");
          return;
        }
        const allowed = await this.db.withTenant(meeting.organizationId, async (tx) => {
          const members = await tx.organizationMember.findMany({ where: { id: { in: present }, status: "ACTIVE", user: { status: "ACTIVE" } }, select: { id: true } });
          const results = await Promise.all(members.map(async (m) => ((await tx.meeting.count({ where: { AND: [{ id: meeting.id }, access(m.id)] } })) ? m.id : null)));
          return new Set(results);
        });
        for (const identity of present) if (!allowed.has(identity)) await provider.remove(room, identity);
  }
}
