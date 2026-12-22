"use client";
// Forms used both by onboarding and by settings.

import { Alert, Button, Input, Select, Textarea } from "@persend/ui";
import { X } from "lucide-react";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { useAction, useDepartments, useRoles } from "../lib/queries";

export function ImageUpload({ label, endpoint, invalidate }: { label: string; endpoint: string; invalidate: unknown[][] }) {
  const upload = useAction(async (file: File) => {
    const body = new FormData();
    body.set("file", file);
    await api(endpoint, { method: "PUT", body });
  }, invalidate);
  return (
    <div className="flex flex-col gap-2">
      <Input label={label} type="file" accept="image/png,image/jpeg,image/webp" hint="PNG, JPEG or WebP, up to 1 MB." disabled={upload.isPending}
        className="py-1.5 text-[13px]" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
      {upload.isPending && <Alert tone="info">Uploading…</Alert>}
      {upload.isSuccess && <Alert tone="success">Image saved.</Alert>}
      {upload.isError && <Alert>{errorMessage(upload.error)}</Alert>}
    </div>
  );
}

export function DepartmentsEditor({ orgId }: { orgId: string }) {
  const departments = useDepartments(orgId);
  const [name, setName] = useState("");
  const keys = [["org", orgId, "departments"]];
  const add = useAction(async () => {
    await api(`/organizations/${orgId}/departments`, { method: "POST", body: { name } });
    setName("");
  }, keys);
  const remove = useAction((id: string) => api(`/organizations/${orgId}/departments/${id}`, { method: "DELETE" }), keys);
  const error = departments.error ?? add.error ?? remove.error;
  return (
    <div className="flex flex-col gap-3">
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="flex-1"><Input label="New department" placeholder="Engineering" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <Button type="submit" disabled={add.isPending}>Add</Button>
      </form>
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      {departments.data?.length === 0 && <p className="text-[13px] text-muted">No departments yet.</p>}
      <ul className="flex flex-col divide-y divide-border">
        {departments.data?.map((d) => (
          <li key={d.id} className="flex items-center justify-between py-2 text-[15px]">
            <span>{d.name} <span className="text-xs text-muted">· {d.memberCount} {d.memberCount === 1 ? "person" : "people"}</span></span>
            <Button variant="ghost" size="sm" aria-label={`Delete ${d.name}`} onClick={() => confirm(`Delete the ${d.name} department?`) && remove.mutate(d.id)}><X className="size-4" /></Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function InviteForm({ orgId }: { orgId: string }) {
  const roles = useRoles(orgId);
  const [emails, setEmails] = useState("");
  const [roleId, setRoleId] = useState("");
  const selected = roleId || roles.data?.find((r) => r.key === "employee")?.id || "";
  const invite = useAction(async () => {
    const result = await api<{ invited: { email: string; link: string }[]; skipped: string[] }>(`/organizations/${orgId}/invitations`, {
      method: "POST", body: { emails: emails.split(/[\s,;]+/).filter(Boolean), roleId: selected },
    });
    setEmails("");
    return result;
  }, [["org", orgId, "invitations"]]);

  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
        <Textarea label="Email addresses" required placeholder="ana@company.com, sam@company.com" hint="Up to 20, separated by commas or new lines." value={emails} onChange={(e) => setEmails(e.target.value)} />
        <Select label="Role" value={selected} onChange={(e) => setRoleId(e.target.value)}>
          {roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
        <Button type="submit" disabled={invite.isPending || !selected}>{invite.isPending ? "Sending…" : "Send invitations"}</Button>
      </form>
      {invite.isError && <Alert>{errorMessage(invite.error)}</Alert>}
      {invite.data && invite.data.skipped.length > 0 && <Alert tone="info">Already members: {invite.data.skipped.join(", ")}</Alert>}
      {invite.data && invite.data.invited.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <Alert tone="success">Invitations created. You can also copy a link and share it yourself — it's shown only now.</Alert>
          {invite.data.invited.map((i) => (
            <div key={i.email} className="flex items-center justify-between gap-2 text-[13px]">
              <span className="truncate">{i.email}</span>
              <Button variant="secondary" size="sm" data-link={i.link} onClick={() => navigator.clipboard.writeText(i.link)}>Copy link</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


