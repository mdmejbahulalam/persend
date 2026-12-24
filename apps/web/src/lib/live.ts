"use client";
// One Socket.IO connection per open workspace; events keep the query cache current.
import { type InfiniteData, type QueryClient, useQueryClient } from "@tanstack/react-query";
import type { ConversationDetail, EventEnvelope, MessageResponse, PresenceState, ServerEventPayloads } from "@persend/shared";
import { useEffect } from "react";
import { io, type Socket } from "socket.io-client";
import { create } from "zustand";
import { api } from "./api";
import { playSound, unlockSound } from "./sound";

export interface MessagePage { data: MessageResponse[]; nextBeforeSeq: number | null }
export interface Thread { root: MessageResponse; replies: MessageResponse[] }

interface LiveState {
  connected: boolean;
  presence: Record<string, PresenceState>;
  /** conversationId → memberId → when the indicator lapses */
  typing: Record<string, Record<string, number>>;
}
export const useLive = create<LiveState>(() => ({ connected: false, presence: {}, typing: {} }));

let socket: Socket | null = null;
export const emit = async (event: string, data: object) => {
  if (!socket?.connected) return null;
  return socket.timeout(5000).emitWithAck(event, data).catch(() => null) as Promise<{ ok: boolean } | null>;
};

function setTyping(conversationId: string, memberId: string, until: number | null) {
  useLive.setState(({ typing }) => {
    const next = { ...typing[conversationId] };
    if (until) next[memberId] = until;
    else delete next[memberId];
    return { typing: { ...typing, [conversationId]: next } };
  });
}

const upsert = (list: MessageResponse[], message: MessageResponse) =>
  list.some((m) => m.id === message.id)
    ? list.map((m) => (m.id === message.id ? message : m))
    : [...list, message].sort((a, b) => a.seq - b.seq);

declare global { interface Window { persendDesktop?: { showWindow(): void } } }

/** Messages from others that came in while this page was open; they are animated into place. */
export const arrived = new Set<string>();

/** Puts a message wherever it is shown. Safe to apply twice. */
export function applyMessage(client: QueryClient, orgId: string, message: MessageResponse, isNew: boolean) {
  const { conversationId, threadRootId, id } = message;
  if (!threadRootId) {
    client.setQueryData<InfiniteData<MessagePage>>(["org", orgId, "messages", conversationId], (old) => {
      if (!old) return old;
      const known = old.pages.some((p) => p.data.some((m) => m.id === id));
      const pages = old.pages.map((page, i) =>
        page.data.some((m) => m.id === id) || (isNew && !known && i === 0) ? { ...page, data: upsert(page.data, message) } : page);
      return { ...old, pages };
    });
  }
  client.setQueryData<Thread>(["org", orgId, "thread", threadRootId ?? id], (old) => {
    if (!old) return old;
    return threadRootId ? { ...old, replies: upsert(old.replies, message) } : { ...old, root: message };
  });
}

export function useLiveConnection(orgId: string, memberId: string) {
  const client = useQueryClient();
  useEffect(() => {
    const connection = io({ path: "/socket.io", addTrailingSlash: false, autoConnect: false, transports: ["websocket"] });
    socket = connection;
    let idle = false;
    let idleTimer: ReturnType<typeof setTimeout>;
    const refresh = (...key: unknown[]) => void client.invalidateQueries({ queryKey: ["org", orgId, ...key] });

    connection.on("connect", async () => {
      const reply = await connection.timeout(5000).emitWithAck("workspace:join", { organizationId: orgId }).catch(() => null);
      if (!reply?.ok) return;
      useLive.setState({ connected: true, presence: reply.presence, typing: {} });
      // Events only arrive from now on, so anything fetched earlier, including on first load, may be out of date.
      refresh();
    });
    connection.on("disconnect", (reason) => {
      useLive.setState({ connected: false });
      if (reason === "io server disconnect") void api("/me").then(() => connection.connect(), () => client.invalidateQueries({ queryKey: ["me"] }));
    });
    // An expired access token is renewed by any API call, after which the handshake succeeds.
    connection.on("connect_error", () => {
      if (!connection.active) setTimeout(() => void api("/me").then(() => connection.connect(), () => {}), 3000);
    });

    connection.on("message:created", ({ data }: EventEnvelope<MessageResponse>) => {
      if (data.sender.id !== memberId) arrived.add(data.id);
      applyMessage(client, orgId, data, true);
      setTyping(data.conversationId, data.sender.id, null);
      refresh("conversations");
      if (data.sender.id !== memberId) connection.emit("delivery:ack", { conversationId: data.conversationId, seq: data.seq });
    });
    connection.on("message:updated", ({ data }: EventEnvelope<MessageResponse>) => {
      applyMessage(client, orgId, data, false);
      refresh("pins", data.conversationId);
      if (data.deletedAt) refresh("conversations");
    });
    for (const [event, field] of [["read:updated", "lastReadSeq"], ["delivery:updated", "lastDeliveredSeq"]] as const) {
      connection.on(event, ({ data }: EventEnvelope<{ conversationId: string; memberId: string; seq: number }>) => {
        if (data.memberId === memberId) {
          if (field === "lastReadSeq") refresh("conversations");
          return;
        }
        client.setQueryData<ConversationDetail>(["org", orgId, "conversation", data.conversationId], (old) =>
          old && { ...old, participants: old.participants.map((p) => (p.id === data.memberId ? { ...p, [field]: data.seq } : p)) });
      });
    }
    connection.on("typing:changed", ({ data }: EventEnvelope<{ conversationId: string; memberId: string; typing: boolean }>) => {
      setTyping(data.conversationId, data.memberId, data.typing ? Date.now() + 6000 : null);
      if (data.typing) setTimeout(() => {
        if ((useLive.getState().typing[data.conversationId]?.[data.memberId] ?? Infinity) <= Date.now()) setTyping(data.conversationId, data.memberId, null);
      }, 6100);
    });
    connection.on("presence:changed", ({ data }: EventEnvelope<{ memberId: string; presence: PresenceState | null }>) => {
      useLive.setState(({ presence }) => {
        const next = { ...presence };
        if (data.presence) next[data.memberId] = data.presence;
        else delete next[data.memberId];
        return { presence: next };
      });
    });
    connection.on("conversation:changed", ({ data }: EventEnvelope<{ conversationId: string }>) => {
      refresh("conversations");
      refresh("channels");
      refresh("conversation", data.conversationId);
      refresh("messages", data.conversationId);
    });

    connection.on("notification:created", ({ data }: EventEnvelope<ServerEventPayloads["notification:created"]>) => {
      refresh("notifications");
      if (data.type === "ANNOUNCEMENT") refresh("announcements");
      // No sound for the conversation already being read.
      const reading = document.visibilityState === "visible" && document.hasFocus() && data.conversationId !== null
        && location.pathname.endsWith(`/c/${data.conversationId}`);
      if (data.sound && !reading) playSound();
      // The browser notification says nothing about the content, which may be on a shared screen.
      if (data.push && document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
        const note = new Notification("PerSend", { body: "You have a new notification." });
        // The desktop app may be hidden in the tray, where focusing alone does nothing.
        note.onclick = () => (window.persendDesktop?.showWindow(), window.focus());
      }
    });

    connection.on("project:changed", () => {
      for (const key of ["projects", "project", "tasks", "task"]) refresh(key);
    });

    connection.on("meeting:changed", () => {
      refresh("meeting");
      refresh("meetings");
    });

    const active = () => {
      clearTimeout(idleTimer);
      if (idle) connection.emit("presence:heartbeat", { idle: (idle = false) });
      idleTimer = setTimeout(() => connection.emit("presence:heartbeat", { idle: (idle = true) }), 10 * 60_000);
    };
    const gestures = ["keydown", "pointerdown"] as const;
    for (const g of gestures) addEventListener(g, unlockSound);
    const inputs = ["keydown", "pointerdown", "pointermove"] as const;
    for (const name of inputs) window.addEventListener(name, active, { passive: true });
    active();
    connection.connect();

    return () => {
      clearTimeout(idleTimer);
      for (const name of inputs) window.removeEventListener(name, active);
      for (const g of gestures) removeEventListener(g, unlockSound);
      connection.removeAllListeners();
      connection.disconnect();
      socket = null;
      useLive.setState({ connected: false, presence: {}, typing: {} });
    };
  }, [client, orgId, memberId]);
}
