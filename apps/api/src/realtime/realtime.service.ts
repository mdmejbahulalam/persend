// Socket.IO: authenticates connections, assigns rooms (clients can never name one), presence and receipts.
import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { createAdapter } from "@socket.io/redis-adapter";
import type { Database } from "@persend/database";
import { clientEvents, type ClientEvent, type EventEnvelope, type PresenceState, type ServerEnv, type ServerEvent, type ServerEventPayloads } from "@persend/shared";
import { parse } from "cookie";
import type { Redis } from "ioredis";
import { jwtVerify } from "jose";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { COOKIES } from "../common/guards.js";
import { DATABASE, ENV, REDIS } from "../tokens.js";
import { policyBlock } from "../security/policy.js";

const admission = {
  organization: { include: { settings: true } }, memberRoles: { include: { role: true } }, conversationMembers: { select: { conversationId: true } },
} as const;

interface SocketData {
  userId: string;
  sessionId: string;
  organizationId?: string;
  memberId?: string;
  idle?: boolean;
  budget: { count: number; since: number };
}
type ClientSocket = Socket<any, any, any, SocketData>;

@Injectable()
export class RealtimeService implements OnApplicationShutdown {
  private io?: Server<any, any, any, SocketData>;
  private sweep?: NodeJS.Timeout;
  private redisClients: Redis[] = [];

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(REDIS) private readonly redis: Redis | null,
  ) {}

  attach(server: HttpServer) {
    const origin = new URL(this.env.WEB_ORIGIN).origin;
    const secret = new TextEncoder().encode(this.env.JWT_SECRET);
    const io = new Server<any, any, any, SocketData>(server, {
      path: "/socket.io",
      addTrailingSlash: false,
      serveClient: false,
      // WebSocket only: browsers always send Origin on it, and several instances need no sticky sessions.
      transports: ["websocket"],
      maxHttpBufferSize: 16_384,
      // Cookies are sent on cross-site handshakes, so the Origin is what stops hijacking.
      // Browsers always send Origin, so a handshake without one is a native app and must bring its own token.
      allowRequest: (req, done) => done(null, req.headers.origin === undefined || req.headers.origin === origin),
    });
    if (this.redis) {
      // Fan-out between API instances. These wait for Redis to come back rather than failing commands.
      this.redisClients = [0, 1].map(() => this.redis!.duplicate({ maxRetriesPerRequest: null }));
      for (const client of this.redisClients) client.on("error", () => {}); // reported by the readiness probe
      io.adapter(createAdapter(this.redisClients[0], this.redisClients[1]));
    }
    io.use(async (socket, next) => {
      try {
        const given: unknown = socket.handshake.auth?.token;
        const token = typeof given === "string" ? given
          : socket.handshake.headers.origin === origin ? parse(socket.handshake.headers.cookie ?? "")[COOKIES.access] : undefined;
        const { payload } = await jwtVerify(token ?? "", secret, { algorithms: ["HS256"] });
        const sessionId = String(payload.sid);
        const userId = await this.liveSession(sessionId);
        if (!userId || userId !== payload.sub) throw new Error("revoked");
        Object.assign(socket.data, { userId, sessionId, budget: { count: 0, since: Date.now() } });
        next();
      } catch {
        next(new Error("UNAUTHENTICATED"));
      }
    });
    io.on("connection", (socket) => this.listen(socket));
    this.io = io;
    // Safety net for expiry and for changes made through another API instance.
    this.sweep = setInterval(() => void this.revalidate(), 30_000).unref();
  }

  async onApplicationShutdown() {
    clearInterval(this.sweep);
    await this.io?.close();
    for (const client of this.redisClients) client.disconnect();
  }

  private async blocked(sessionId: string, member: { organizationId: string; organization: { settings: { security: unknown } | null }; memberRoles: { role: { key: string } }[] }) {
    const session = await this.db.platform.userSession.findUniqueOrThrow({ where: { id: sessionId }, include: { user: { select: { twoFactorEnabledAt: true } } } });
    return policyBlock(member.organizationId, member.organization.settings?.security,
      { twoFactor: session.user.twoFactorEnabledAt !== null, ssoOrganizationId: session.ssoOrganizationId }, member.memberRoles.map((m) => m.role.key)) !== null;
  }

  private async liveSession(sessionId: string) {
    const session = await this.db.platform.userSession.findUnique({ where: { id: sessionId }, include: { user: true } });
    return session && !session.revokedAt && session.expiresAt > new Date() && session.user.status === "ACTIVE" ? session.userId : null;
  }

  private listen(socket: ClientSocket) {
    const on = <E extends ClientEvent>(event: E, handler: (data: any) => Promise<object | void>) => {
      socket.on(event as string, async (raw: unknown, ack?: (result: object) => void) => {
        const reply = typeof ack === "function" ? ack : () => {};
        const { budget } = socket.data;
        if (Date.now() - budget.since > 10_000) Object.assign(budget, { count: 0, since: Date.now() });
        if (++budget.count > 100) return reply({ ok: false, error: "RATE_LIMITED" });
        const parsed = clientEvents[event].safeParse(raw);
        if (!parsed.success) return reply({ ok: false, error: "VALIDATION_FAILED" });
        try {
          reply({ ok: true, ...(await handler(parsed.data)) });
        } catch {
          reply({ ok: false, error: "FORBIDDEN" });
        }
      });
    };
    const joined = () => {
      const { organizationId, memberId } = socket.data;
      if (!organizationId || !memberId) throw new Error("no workspace");
      return { organizationId, memberId };
    };

    on("workspace:join", async ({ organizationId }) => {
      const member = await this.db.withTenant(organizationId, (tx) => tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: socket.data.userId } },
        include: admission,
      }));
      if (!member || member.status !== "ACTIVE" || member.organization.status !== "ACTIVE") throw new Error("not a member");
      if (await this.blocked(socket.data.sessionId, member)) throw new Error("sign-in not sufficient");
      await this.leaveWorkspace(socket);
      Object.assign(socket.data, { organizationId, memberId: member.id, idle: false });
      await socket.join([
        `session:${socket.data.sessionId}`, `user:${socket.data.userId}`, `org:${organizationId}`, `member:${member.id}`,
        ...member.conversationMembers.map((c) => `conv:${c.conversationId}`),
      ]);
      await this.presenceChanged(organizationId, member.id);
      return { presence: await this.snapshot(organizationId) };
    });
    on("presence:heartbeat", async ({ idle }) => {
      const { organizationId, memberId } = joined();
      if (socket.data.idle === idle) return;
      socket.data.idle = idle;
      await this.presenceChanged(organizationId, memberId);
    });
    for (const typing of [true, false]) {
      on(typing ? "typing:start" : "typing:stop", async ({ conversationId }) => {
        const { organizationId, memberId } = joined();
        if (!socket.rooms.has(`conv:${conversationId}`)) throw new Error("not in conversation");
        socket.to(`conv:${conversationId}`).emit("typing:changed", this.envelope(organizationId, { conversationId, memberId, typing }));
      });
    }
    for (const [event, column, out] of [
      ["read:mark", "lastReadSeq", "read:updated"],
      ["delivery:ack", "lastDeliveredSeq", "delivery:updated"],
    ] as const) {
      on(event, async ({ conversationId, seq }) => {
        const { organizationId, memberId } = joined();
        const conversation = await this.db.withTenant(organizationId, async (tx) => {
          const row = await tx.conversation.findUnique({ where: { id: conversationId } });
          if (!row) return null;
          // Only moves forward, and never past what exists.
          const value = BigInt(Math.min(seq, Number(row.lastSeq)));
          const { count } = await tx.conversationMember.updateMany({
            where: { conversationId, memberId, [column]: { lt: value } }, data: { [column]: value },
          });
          if (column === "lastReadSeq") {
            // Reading a conversation also clears what it notified you about.
            await tx.notification.updateMany({ where: { recipientId: memberId, entityType: "conversation", entityId: conversationId, readAt: null }, data: { readAt: new Date() } });
          }
          return count ? { type: row.type, value: Number(value) } : null;
        });
        if (!conversation) return;
        const data = { conversationId, memberId, seq: conversation.value };
        // Receipts are shown in direct and group conversations only; in channels they stay private.
        const rooms = conversation.type === "CHANNEL" ? [`member:${memberId}`] : [`conv:${conversationId}`];
        this.send(rooms, organizationId, out, data);
      });
    }
    socket.on("disconnect", () => void this.leaveWorkspace(socket).catch(() => {}));
  }

  private async leaveWorkspace(socket: ClientSocket) {
    const { organizationId, memberId } = socket.data;
    if (!organizationId || !memberId) return;
    socket.data.organizationId = socket.data.memberId = undefined;
    for (const room of [...socket.rooms]) if (room !== socket.id) await socket.leave(room);
    await this.presenceChanged(organizationId, memberId);
  }

  private envelope<T>(organizationId: string, data: T): EventEnvelope<T> {
    return { id: crypto.randomUUID(), organizationId, at: new Date().toISOString(), data };
  }

  private send<E extends ServerEvent>(rooms: string[], organizationId: string, event: E, data: ServerEventPayloads[E]) {
    if (rooms.length) this.io?.to(rooms).emit(event, this.envelope(organizationId, data));
  }

  toConversation<E extends ServerEvent>(organizationId: string, conversationId: string, event: E, data: ServerEventPayloads[E]) {
    this.send([`conv:${conversationId}`], organizationId, event, data);
  }

  /** Subscribes people to a conversation and tells their clients to refresh it. */
  async added(organizationId: string, conversationId: string, memberIds: string[]) {
    for (const id of memberIds) this.io?.in(`member:${id}`).socketsJoin(`conv:${conversationId}`);
    this.send(memberIds.map((id) => `member:${id}`), organizationId, "conversation:changed", { conversationId });
  }

  removed(organizationId: string, conversationId: string, memberIds: string[]) {
    for (const id of memberIds) this.io?.in(`member:${id}`).socketsLeave(`conv:${conversationId}`);
    this.send(memberIds.map((id) => `member:${id}`), organizationId, "conversation:changed", { conversationId });
    this.toConversation(organizationId, conversationId, "conversation:changed", { conversationId });
  }

  /** Drops connections whose session or membership is no longer valid. */
  async revalidate(userId?: string) {
    for (const socket of this.io?.sockets.sockets.values() ?? []) {
      if (userId && socket.data.userId !== userId) continue;
      try {
        const { sessionId, organizationId, memberId } = socket.data;
        if (!(await this.liveSession(sessionId))) {
          socket.disconnect(true);
          continue;
        }
        if (!organizationId || !memberId) continue;
        const member = await this.db.withTenant(organizationId, (tx) => tx.organizationMember.findUnique({
          where: { id: memberId },
          include: admission,
        }));
        if (!member || member.status !== "ACTIVE" || member.organization.status !== "ACTIVE" || (await this.blocked(sessionId, member))) {
          socket.disconnect(true);
          continue;
        }
        const allowed = new Set(member.conversationMembers.map((c) => `conv:${c.conversationId}`));
        for (const room of [...socket.rooms]) if (room.startsWith("conv:") && !allowed.has(room)) await socket.leave(room);
      } catch {
        socket.disconnect(true);
      }
    }
  }

  private async states(organizationId: string, room: string): Promise<Map<string, PresenceState>> {
    const sockets = (await this.io?.in(room).fetchSockets()) ?? [];
    const active = new Map<string, boolean>();
    for (const s of sockets) {
      const { memberId, organizationId: org, idle } = s.data as SocketData;
      if (memberId && org === organizationId) active.set(memberId, (active.get(memberId) ?? false) || !idle);
    }
    if (!active.size) return new Map();
    const manual = await this.db.withTenant(organizationId, (tx) => tx.organizationMember.findMany({
      where: { id: { in: [...active.keys()] } }, select: { id: true, user: { select: { presence: true } } },
    }));
    return new Map(manual.map(({ id, user }) => {
      const chosen = user.presence && (!user.presence.expiresAt || user.presence.expiresAt > new Date()) ? user.presence.status : null;
      const state = chosen === "BUSY" || chosen === "DND" || chosen === "AWAY" ? chosen : active.get(id) ? "AVAILABLE" : "AWAY";
      return [id, state];
    }));
  }

  private async snapshot(organizationId: string) {
    return Object.fromEntries(await this.states(organizationId, `org:${organizationId}`));
  }

  async presenceChanged(organizationId: string, memberId: string) {
    const state = (await this.states(organizationId, `member:${memberId}`)).get(memberId) ?? null;
    this.send([`org:${organizationId}`], organizationId, "presence:changed", { memberId, presence: state });
  }

  async isOnline(memberId: string) {
    return ((await this.io?.in(`member:${memberId}`).fetchSockets()) ?? []).length > 0;
  }

  toMember<E extends ServerEvent>(organizationId: string, memberId: string, event: E, data: ServerEventPayloads[E]) {
    this.send([`member:${memberId}`], organizationId, event, data);
  }

  /** A manual status change applies in every workspace the person has open. */
  async statusChanged(userId: string) {
    const seen = new Set<string>();
    for (const s of (await this.io?.in(`user:${userId}`).fetchSockets()) ?? []) {
      const { organizationId, memberId } = s.data as SocketData;
      if (organizationId && memberId && !seen.has(memberId)) {
        seen.add(memberId);
        await this.presenceChanged(organizationId, memberId);
      }
    }
  }
}
