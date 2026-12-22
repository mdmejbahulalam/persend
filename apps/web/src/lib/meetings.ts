"use client";
import { useQuery } from "@tanstack/react-query";
import type { MeetingList } from "@persend/shared";
import { api } from "./api";

export const useMeetings = (organizationId: string) =>
  useQuery({ queryKey: ["org", organizationId, "meetings"], queryFn: () => api<MeetingList>(`/organizations/${organizationId}/meetings`) });
