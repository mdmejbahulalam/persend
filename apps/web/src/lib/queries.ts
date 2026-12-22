"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DepartmentResponse, MeResponse, OrganizationResponse, RoleResponse } from "@persend/shared";
import { api } from "./api";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api<MeResponse>("/me") });

export const useOrganization = (id: string | undefined) =>
  useQuery({ queryKey: ["org", id], queryFn: () => api<OrganizationResponse>(`/organizations/${id}`), enabled: Boolean(id) });

export const useDepartments = (orgId: string, enabled = true) =>
  useQuery({ queryKey: ["org", orgId, "departments"], queryFn: () => api<DepartmentResponse[]>(`/organizations/${orgId}/departments`), enabled });

export const useRoles = (orgId: string, enabled = true) =>
  useQuery({ queryKey: ["org", orgId, "roles"], queryFn: () => api<RoleResponse[]>(`/organizations/${orgId}/roles`), enabled });

/** A write followed by refreshing whatever it may have changed. */
export function useAction<V = void, R = void>(run: (value: V) => Promise<R>, invalidate: unknown[][] = []) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => Promise.all(invalidate.map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}
