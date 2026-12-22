"use client";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttachmentResponse, ConversationDetail, ConversationResponse, MessageResponse, RichNode } from "@persend/shared";
import { create } from "zustand";
import { api, errorMessage } from "./api";
import { applyMessage, type MessagePage } from "./live";

export const useConversations = (orgId: string) =>
  useQuery({ queryKey: ["org", orgId, "conversations"], queryFn: () => api<ConversationResponse[]>(`/organizations/${orgId}/conversations`) });

export const useConversation = (orgId: string, id: string) =>
  useQuery({ queryKey: ["org", orgId, "conversation", id], queryFn: () => api<ConversationDetail>(`/organizations/${orgId}/conversations/${id}`), retry: false });

export const useMessages = (orgId: string, id: string, enabled: boolean) =>
  useInfiniteQuery({
    queryKey: ["org", orgId, "messages", id], enabled,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<MessagePage>(`/organizations/${orgId}/conversations/${id}/messages${pageParam ? `?beforeSeq=${pageParam}` : ""}`),
    getNextPageParam: (last) => last.nextBeforeSeq,
  });

export interface Outgoing {
  clientMessageId: string;
  conversationId: string;
  threadRootId: string | null;
  content: RichNode;
  files: AttachmentResponse[];
  error?: string;
}
/** Messages on their way, or that failed to send. */
export const useOutbox = create<{ items: Outgoing[] }>(() => ({ items: [] }));
const patch = (id: string, change: Partial<Outgoing> | null) =>
  useOutbox.setState(({ items }) => ({
    items: change ? items.map((i) => (i.clientMessageId === id ? { ...i, ...change } : i)) : items.filter((i) => i.clientMessageId !== id),
  }));

export function useSend(orgId: string) {
  const client = useQueryClient();
  const deliver = async (item: Outgoing) => {
    patch(item.clientMessageId, { error: undefined });
    try {
      // The same id on a retry means the server never stores it twice.
      const message = await api<MessageResponse>(`/organizations/${orgId}/conversations/${item.conversationId}/messages`, {
        method: "POST", body: { clientMessageId: item.clientMessageId, content: item.content, threadRootId: item.threadRootId, ...(item.files.length && { fileIds: item.files.map((f) => f.id) }) },
      });
      applyMessage(client, orgId, message, true);
      patch(item.clientMessageId, null);
      void client.invalidateQueries({ queryKey: ["org", orgId, "conversations"] });
    } catch (error) {
      patch(item.clientMessageId, { error: errorMessage(error) });
    }
  };
  return {
    send(conversationId: string, content: RichNode, files: AttachmentResponse[] = [], threadRootId: string | null = null) {
      const item = { clientMessageId: crypto.randomUUID(), conversationId, threadRootId, content, files };
      useOutbox.setState(({ items }) => ({ items: [...items, item] }));
      void deliver(item);
    },
    retry: deliver,
    discard: (id: string) => patch(id, null),
  };
}

export const useEnterToSend = create<{ enter: boolean; toggle: () => void }>((set) => ({
  enter: typeof window === "undefined" || window.localStorage.getItem("tt-enter-to-send") !== "false",
  toggle: () => set(({ enter }) => {
    window.localStorage.setItem("tt-enter-to-send", String(!enter));
    return { enter: !enter };
  }),
}));
