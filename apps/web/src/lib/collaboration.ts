"use client";
import { useQuery } from "@tanstack/react-query";
import type { CustomEmojiResponse, DraftResponse, TeamResponse } from "@persend/shared";
import { api } from "./api";

export const useEmojis = (orgId: string) =>
  useQuery({ queryKey: ["org", orgId, "emojis"], queryFn: () => api<CustomEmojiResponse[]>(`/organizations/${orgId}/emojis`), staleTime: 60_000 });

export const useTeams = (orgId: string, enabled: boolean) =>
  useQuery({ queryKey: ["org", orgId, "teams"], queryFn: () => api<TeamResponse[]>(`/organizations/${orgId}/teams`), enabled, staleTime: 60_000 });

export const useDrafts = (orgId: string) =>
  useQuery({ queryKey: ["org", orgId, "drafts"], queryFn: () => api<DraftResponse[]>(`/organizations/${orgId}/drafts`) });

export const emojiUrl = (orgId: string, name: string) => `/api/v1/organizations/${orgId}/emojis/${encodeURIComponent(name)}/image`;

/** Times offered for reminders and scheduled messages, worked out from now. */
export function laterChoices(now = new Date()) {
  const at = (days: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  return [
    { label: "In 20 minutes", date: new Date(now.getTime() + 20 * 60_000) },
    { label: "In 1 hour", date: new Date(now.getTime() + 60 * 60_000) },
    { label: "Tomorrow at 9:00", date: at(1, 9) },
    { label: "Next Monday at 9:00", date: at(((8 - now.getDay()) % 7) || 7, 9) },
  ];
}

export const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
