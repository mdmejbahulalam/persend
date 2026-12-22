import { parseServerEnv } from "@persend/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { livekit, type MeetingProvider } from "../src/providers/meetings.js";
import { startHarness } from "./harness.js";

// Stands in for the video server: who is in which room.
const rooms = new Map<string, Set<string>>();
const provider: MeetingProvider = {
  async ticket(room, identity) {
    rooms.set(room, (rooms.get(room) ?? new Set()).add(identity));
    return { url: "ws://video.test", token: `${room}|${identity}` };
  },
  participants: async (room) => [...(rooms.get(room) ?? [])],
  remove: async (room, identity) => void rooms.get(room)?.delete(identity),
  close: async (room) => void rooms.delete(room),
};

let h: Awaited<ReturnType<typeof startHarness>>;
let acme: Awaited<ReturnType<typeof h.organization>>;
let other: Awaited<ReturnType<typeof h.organization>>;
let ana: Awaited<ReturnType<typeof acme.join>>;
let ben: Awaited<ReturnType<typeof acme.join>>;
let cy: Awaited<ReturnType<typeof acme.join>>;

const meetings = () => `${acme.path}/meetings`;
const start = async (body: object) => (await ana.client.post(meetings(), body)).body.id as string;
const inRoom = (meetingId: string) => [...(rooms.get(`${acme.id}:${meetingId}`) ?? [])];

beforeAll(async () => {
  h = await startHarness({ meetings: provider });
  acme = await h.organization("acme");
  other = await h.organization("other");
  ana = await acme.join("ana", "employee");
  ben = await acme.join("ben", "employee");
  cy = await acme.join("cy", "employee");
}, 120_000);
afterAll(() => h?.stop());

describe("meetings", () => {
  it("admit the host and the people invited, and nobody else", async () => {
    const id = await start({ title: "Standup", memberIds: [ben.memberId] });
    const one = `${meetings()}/${id}`;
    expect((await ben.client.get(one)).body).toMatchObject({ title: "Standup", status: "LIVE", isHost: false });
    expect((await ben.client.post(`${one}/join`, {})).body).toMatchObject({ token: `${acme.id}:${id}|${ben.memberId}` });
    expect((await ben.client.get(`${acme.path}/notifications`)).body.data[0]).toMatchObject({ type: "MEETING_INVITE", preview: "Standup" });
    for (const path of [one, `${one}/join`]) {
      const res = path === one ? await cy.client.get(path) : await cy.client.post(path, {});
      expect(res.status).toBe(404);
    }
    expect((await cy.client.get(meetings())).body.data).toEqual([]);
    expect((await ben.client.post(`${one}/end`, {})).status).toBe(403);
    expect((await ben.client.post(`${one}/invitations`, { memberIds: [cy.memberId] })).status).toBe(403);
  });

  it("are invisible to other organizations", async () => {
    const id = await start({ title: "Private" });
    const stranger = other.owner.client;
    expect((await stranger.get(`${meetings()}/${id}`)).status).toBe(404);
    expect((await stranger.get(`${other.path}/meetings/${id}`)).status).toBe(404);
    expect((await stranger.post(`${other.path}/meetings/${id}/join`, {})).status).toBe(404);
    expect((await ana.client.post(meetings(), { title: "x", memberIds: [other.owner.memberId] })).status).toBe(404);
  });

  it("put a removed person out and keep them out", async () => {
    const id = await start({ title: "Review", memberIds: [ben.memberId] });
    const one = `${meetings()}/${id}`;
    await ben.client.post(`${one}/join`, {});
    expect((await ana.client.delete(`${one}/participants/${ben.memberId}`)).status).toBe(204);
    expect(inRoom(id)).not.toContain(ben.memberId);
    expect((await ben.client.post(`${one}/join`, {})).status).toBe(404);
    await ana.client.post(`${one}/invitations`, { memberIds: [ben.memberId] });
    expect((await ben.client.post(`${one}/join`, {})).status).toBe(200);
  });

  it("follow the conversation: losing the channel loses the call at once", async () => {
    const channel = (await ana.client.post(`${acme.path}/channels`, { name: "war-room", type: "PRIVATE" })).body.id;
    expect((await ana.client.post(`${acme.path}/conversations/${channel}/members`, { memberIds: [ben.memberId] })).status).toBe(204);
    const id = await start({ title: "War room", conversationId: channel });
    expect(await start({ title: "Again", conversationId: channel })).toBe(id);
    expect((await cy.client.post(`${meetings()}/${id}/join`, {})).status).toBe(404);
    expect((await ben.client.post(`${meetings()}/${id}/join`, {})).status).toBe(200);
    expect((await ana.client.delete(`${acme.path}/conversations/${channel}/members/${ben.memberId}`)).status).toBe(204);
    expect(inRoom(id)).not.toContain(ben.memberId);
    expect((await ben.client.post(`${meetings()}/${id}/join`, {})).status).toBe(404);
  });

  it("can be ended or cancelled by the host", async () => {
    const live = await start({ title: "Now" });
    await ana.client.post(`${meetings()}/${live}/join`, {});
    expect((await ana.client.post(`${meetings()}/${live}/end`, {})).status).toBe(204);
    expect((await ana.client.get(`${meetings()}/${live}`)).body.status).toBe("ENDED");
    expect(inRoom(live)).toEqual([]);
    expect((await ana.client.post(`${meetings()}/${live}/join`, {})).status).toBe(409);

    const later = await start({ title: "Later", scheduledStart: new Date(Date.now() + 86_400_000).toISOString() });
    expect((await ana.client.get(`${meetings()}/${later}`)).body.status).toBe("SCHEDULED");
    await ana.client.post(`${meetings()}/${later}/end`, {});
    expect((await ana.client.get(`${meetings()}/${later}`)).body.status).toBe("CANCELLED");
  });

  it("say so, and offer no calls, when no video server is configured", async () => {
    const h2 = await startHarness({ meetings: null });
    try {
      const org = await h2.organization("bare");
      expect((await org.owner.client.get(`${org.path}/meetings`)).body).toEqual({ available: false, data: [] });
      expect((await org.owner.client.post(`${org.path}/meetings`, { title: "No" })).status).toBe(503);
    } finally {
      await h2.stop();
    }
  }, 120_000);

  it("hand out short passes for one room and one person", async () => {
    const real = livekit(parseServerEnv({
      DATABASE_URL: "postgresql://x@localhost/x", JWT_SECRET: "j".repeat(40),
      LIVEKIT_URL: "ws://localhost:7880", LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "s".repeat(40),
    }))!;
    const { token } = await real.ticket("org:meeting", "member-1", "Ana");
    const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
    expect(claims).toMatchObject({ sub: "member-1", iss: "devkey", video: { roomJoin: true, room: "org:meeting" } });
    expect(claims.video.roomAdmin).toBeUndefined();
    expect(claims.exp - claims.nbf).toBeLessThanOrEqual(600);
  });
});
