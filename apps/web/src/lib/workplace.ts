"use client";
import { useQuery } from "@tanstack/react-query";
import type { NotificationResponse } from "@persend/shared";
import { api } from "./api";

export const useNotifications = (orgId: string) =>
  useQuery({
    queryKey: ["org", orgId, "notifications"],
    queryFn: () => api<{ data: NotificationResponse[]; unread: number }>(`/organizations/${orgId}/notifications`),
    refetchInterval: 60_000,
  });
