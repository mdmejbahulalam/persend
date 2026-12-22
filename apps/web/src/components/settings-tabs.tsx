"use client";
import { PersonLink } from "./person-link";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  ORGANIZATION_SIZES, PERMISSIONS, type InvitationResponse, type MemberResponse, type Permission, type RoleResponse,
} from "@persend/shared";
import { Alert, Button, Dialog, Input, Loading, Select, Textarea } from "@persend/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { useAction, useDepartments, useRoles } from "../lib/queries";
import { ImageUpload } from "./forms";
import { useWorkspace } from "./workspace";

export function Card({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5">
      <div>
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {description && <p className="text-[13px] text-muted">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export function General() {
  const { org, can } = useWorkspace();
  const router = useRouter();
  const [form, setForm] = useState({ name: org.name, slug: org.slug, description: org.description ?? "", sizeRange: org.sizeRange ?? "1-10", timeZone: org.timeZone });
  const [confirmSlug, setConfirmSlug] = useState("");
  const editable = can("organization.update");
  const save = useAction(async () => {
    await api(`/organizations/${org.id}`, { method: "PATCH", body: form });
    if (form.slug !== org.slug) router.replace(`/w/${form.slug}/settings`);
  }, [["me"], ["org", org.id]]);
  const remove = useAction(async () => {
    await api(`/organizations/${org.id}`, { method: "DELETE", body: { confirmSlug } });
    window.location.assign("/onboarding");
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  return (
    <>
      <Card title="Organization" description={editable ? undefined : "Only administrators can change these."}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
          {save.isSuccess && <Alert tone="success">Saved.</Alert>}
          <Input label="Name" required disabled={!editable} value={form.name} onChange={set("name")} />
          <Input label="Workspace URL" required disabled={!editable} value={form.slug} onChange={set("slug")} hint="Changing this breaks existing links." />
          <Textarea label="Description" disabled={!editable} value={form.description} onChange={set("description")} />
          <Select label="Size" disabled={!editable} value={form.sizeRange} onChange={set("sizeRange")}>
            {ORGANIZATION_SIZES.map((s) => <option key={s} value={s}>{s} people</option>)}
          </Select>
          <Select label="Time zone" disabled={!editable} value={form.timeZone} onChange={set("timeZone")}>
            {[...new Set([form.timeZone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => <option key={z}>{z}</option>)}
          </Select>
          {editable && <Button type="submit" className="self-start" disabled={save.isPending}>Save changes</Button>}
        </form>
      </Card>
      {editable && <Card title="Logo"><ImageUpload label="Organization logo" endpoint={`/organizations/${org.id}/logo`} invalidate={[["me"], ["org", org.id]]} /></Card>}
      {can("organization.delete") && (
        <Card title="Delete workspace" description={`Everyone loses access to ${org.name} immediately. Type ${org.slug} to confirm.`}>
          {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
          <Input label="Workspace URL" value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} />
          <Button variant="secondary" className="self-start text-danger" disabled={confirmSlug !== org.slug || remove.isPending} onClick={() => remove.mutate()}>Delete workspace</Button>
        </Card>
      )}
    </>
  );
}

function MemberEditor({ member, onClose }: { member: MemberResponse; onClose: () => void }) {
  const { org, can } = useWorkspace();
  const roles = useRoles(org.id);
  const departments = useDepartments(org.id);
  const [form, setForm] = useState({
    jobTitle: member.jobTitle ?? "", employeeId: member.employeeId ?? "", workLocation: member.workLocation ?? "",
    departmentId: member.department?.id ?? "",
  });
  const [roleId, setRoleId] = useState(member.roles[0]?.id ?? "");
  const self = member.id === org.membership.memberId;
  const base = `/organizations/${org.id}/members/${member.id}`;
  const keys = [["org", org.id]];
  const save = useAction(async () => {
    await api(base, { method: "PATCH", body: { ...form, departmentId: form.departmentId || null } });
    if (can("role.manage") && roleId !== member.roles[0]?.id) await api(`${base}/roles`, { method: "PUT", body: { roleIds: [roleId] } });
    onClose();
  }, keys);
  const status = useAction(async (next: string) => {
    await api(`${base}/status`, { method: "PUT", body: { status: next } });
    onClose();
  }, keys);
  const error = save.error ?? status.error;

  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      <Input label="Job title" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} />
      <Input label="Employee ID" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
      <Input label="Work location" value={form.workLocation} onChange={(e) => setForm({ ...form, workLocation: e.target.value })} />
      <Select label="Department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
        <option value="">None</option>
        {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </Select>
      {can("role.manage") && (
        <Select label="Role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
          {roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {can("member.remove") && !self && (
          <div className="mr-auto flex gap-2">
            {member.status === "ACTIVE"
              ? <Button variant="ghost" onClick={() => status.mutate("SUSPENDED")}>Suspend</Button>
              : <Button variant="ghost" onClick={() => status.mutate("ACTIVE")}>Reactivate</Button>}
            {member.status !== "REMOVED" && (
              <Button variant="ghost" className="text-danger" onClick={() => confirm(`Remove ${member.fullName} from ${org.name}?`) && status.mutate("REMOVED")}>Remove</Button>
            )}
          </div>
        )}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Save</Button>
      </div>
    </form>
  );
}

export function Members() {
  const { org } = useWorkspace();
  const [editing, setEditing] = useState<MemberResponse | null>(null);
  const members = useInfiniteQuery({
    queryKey: ["org", org.id, "members", "manage"],
    initialPageParam: "",
    queryFn: ({ pageParam }) => api<{ data: MemberResponse[]; nextCursor: string | null }>(`/organizations/${org.id}/members${pageParam ? `?cursor=${pageParam}` : ""}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Card title="Members">
      {members.isError && <Alert>{errorMessage(members.error)}</Alert>}
      {members.isPending && <Loading />}
      <ul className="divide-y divide-border">
        {members.data?.pages.flatMap((p) => p.data).map((m) => (
          <li key={m.id} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1">
              <PersonLink id={m.id} className="block truncate text-[14px] font-medium hover:underline">{m.fullName}</PersonLink>
              <span className="block truncate text-xs text-muted">{m.email} · {m.roles.map((r) => r.name).join(", ")}{m.status !== "ACTIVE" && ` · ${m.status.toLowerCase()}`}</span>
            </span>
            <Button variant="secondary" size="sm" onClick={() => setEditing(m)} aria-label={`Manage ${m.fullName}`}>Manage</Button>
          </li>
        ))}
      </ul>
      {members.hasNextPage && <Button variant="secondary" onClick={() => members.fetchNextPage()}>Load more</Button>}
      <Dialog open={Boolean(editing)} title={editing?.fullName ?? ""} onClose={() => setEditing(null)}>
        {editing && <MemberEditor key={editing.id} member={editing} onClose={() => setEditing(null)} />}
      </Dialog>
    </Card>
  );
}

export function PendingList() {
  const { org } = useWorkspace();
  const key = ["org", org.id, "invitations"];
  const invitations = useQuery({ queryKey: key, queryFn: () => api<InvitationResponse[]>(`/organizations/${org.id}/invitations`) });
  const revoke = useAction((id: string) => api(`/organizations/${org.id}/invitations/${id}`, { method: "DELETE" }), [key]);
  return (
    <Card title="Pending invitations">
      {invitations.isError && <Alert>{errorMessage(invitations.error)}</Alert>}
      {invitations.data?.length === 0 && <p className="text-[13px] text-muted">None waiting.</p>}
      <ul className="divide-y divide-border">
        {invitations.data?.map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block truncate text-[14px]">{i.email}</span>
              <span className="block text-xs text-muted">{i.role} · expires {new Date(i.expiresAt).toLocaleDateString()}</span>
            </span>
            <Button variant="ghost" size="sm" onClick={() => revoke.mutate(i.id)} aria-label={`Withdraw invitation to ${i.email}`}>Withdraw</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function RoleEditor({ role, onClose }: { role: RoleResponse | null; onClose: () => void }) {
  const { org, can } = useWorkspace();
  const [name, setName] = useState(role?.name ?? "");
  const [selected, setSelected] = useState(new Set<Permission>(role?.permissions ?? []));
  const locked = role?.key === "owner";
  const keys = [["org", org.id]];
  const save = useAction(async () => {
    await api(`/organizations/${org.id}/roles${role ? `/${role.id}` : ""}`, {
      method: role ? "PATCH" : "POST", body: { name, permissions: [...selected] },
    });
    onClose();
  }, keys);
  const remove = useAction(async () => {
    await api(`/organizations/${org.id}/roles/${role!.id}`, { method: "DELETE" });
    onClose();
  }, keys);
  const error = save.error ?? remove.error;

  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      {locked && <Alert tone="info">The Owner role always has every permission.</Alert>}
      <Input label="Role name" required minLength={2} disabled={role?.isSystem} value={name} onChange={(e) => setName(e.target.value)} />
      <fieldset disabled={locked} className="max-h-72 overflow-y-auto rounded-md border border-border p-2">
        <legend className="sr-only">Permissions</legend>
        {(Object.entries(PERMISSIONS) as [Permission, string][]).map(([key, description]) => (
          <label key={key} className="flex items-center gap-2 py-1 text-[13px]">
            <input type="checkbox" checked={selected.has(key)} disabled={!can(key)}
              onChange={(e) => { const next = new Set(selected); if (e.target.checked) next.add(key); else next.delete(key); setSelected(next); }} />
            {description}
          </label>
        ))}
      </fieldset>
      <div className="flex justify-end gap-2">
        {role && !role.isSystem && <Button variant="ghost" className="mr-auto text-danger" onClick={() => remove.mutate()}>Delete role</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {!locked && <Button type="submit" disabled={save.isPending}>Save</Button>}
      </div>
    </form>
  );
}

export function Roles() {
  const { org, can } = useWorkspace();
  const roles = useRoles(org.id);
  const [editing, setEditing] = useState<{ role: RoleResponse | null } | null>(null);
  return (
    <Card title="Roles and permissions" description="Changes apply immediately.">
      {roles.isError && <Alert>{errorMessage(roles.error)}</Alert>}
      <ul className="divide-y divide-border">
        {roles.data?.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2">
            <span>
              <span className="block text-[14px] font-medium">{r.name}</span>
              <span className="block text-xs text-muted">{r.memberCount} {r.memberCount === 1 ? "person" : "people"} · {r.permissions.length} permissions</span>
            </span>
            {can("role.manage") && <Button variant="secondary" size="sm" onClick={() => setEditing({ role: r })} aria-label={`Edit ${r.name}`}>Edit</Button>}
          </li>
        ))}
      </ul>
      {can("role.manage") && <Button className="self-start" onClick={() => setEditing({ role: null })}>New role</Button>}
      <Dialog open={Boolean(editing)} title={editing?.role ? "Edit role" : "New role"} onClose={() => setEditing(null)}>
        {editing && <RoleEditor key={editing.role?.id ?? "new"} role={editing.role} onClose={() => setEditing(null)} />}
      </Dialog>
    </Card>
  );
}
