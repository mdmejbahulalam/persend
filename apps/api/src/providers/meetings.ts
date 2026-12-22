// The only place that knows which video server is used.
import type { ServerEnv } from "@persend/shared";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export interface MeetingProvider {
  /** A short-lived pass into one room, for one person. */
  ticket(room: string, identity: string, name: string): Promise<{ url: string; token: string }>;
  participants(room: string): Promise<string[]>;
  remove(room: string, identity: string): Promise<void>;
  close(room: string): Promise<void>;
}

export function livekit(env: ServerEnv): MeetingProvider | null {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = env;
  if (!url || !key || !secret) return null;
  const rooms = new RoomServiceClient(url.replace(/^ws/, "http"), key, secret);
  // The server forgets a room once everyone has left; that is the result we wanted.
  const gone = (error: { status?: number; code?: string }) => {
    if (error.status !== 404 && error.code !== "not_found") throw error;
  };
  return {
    async ticket(room, identity, name) {
      const access = new AccessToken(key, secret, { identity, name, ttl: "10m" });
      access.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true });
      return { url, token: await access.toJwt() };
    },
    participants: (room) => rooms.listParticipants(room).then((list) => list.map((p) => p.identity), (e) => (gone(e), [])),
    remove: (room, identity) => rooms.removeParticipant(room, identity).then(() => {}, gone),
    close: (room) => rooms.deleteRoom(room).then(() => {}, gone),
  };
}
