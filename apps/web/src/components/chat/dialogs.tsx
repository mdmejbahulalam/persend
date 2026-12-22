"use client";
import { useQuery } from "@tanstack/react-query";
import type { ChannelKind, ConversationResponse, MemberResponse } from "@persend/shared";
import { Alert, Button, Dialog, Input, Select } from "@persend/ui";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction, useDepartments } from "../../lib/queries";
import { useWorkspace } from "../workspace";

export function PeoplePicker({ selected, onChange, exclude = [] }: { selected: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
  const { org } = useWorkspace();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const members = useQuery({
    queryKey: ["org", org.id, "members", "picker", q],
    queryFn: () => api<{ data: MemberResponse[] }>(`/organizations/${org.id}/members?limit=100${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  });
  const options = members.data?.data.filter((m) => m.status === "ACTIVE" && !exclude.includes(m.id) && m.id !== org.membership.memberId) ?? [];
  return (
    <div className="flex flex-col gap-2">
      <Input label="Find people" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
      {members.isError && <Alert>{errorMessage(members.error)}</Alert>}
      <ul className="max-h-56 overflow-y-auto">
        {options.map((m) => (
          <li key={m.id}>
            <label className="flex items-center gap-2 py-1 text-[14px]">
              <input type="checkbox" checked={selected.includes(m.id)}
                onChange={(e) => onChange(e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id))} />
              {m.fullName}<span className="text-xs text-muted">{m.jobTitle}</span>
            </label>
          </li>
        ))}
        {members.data && options.length === 0 && <li className="text-[13px] text-muted">No one to show.</li>}
      </ul>
    </div>
  );
}

/** Opens (or creates) the conversation with these people. */
export function useStartConversation() {
  const { org } = useWorkspace();
  const router = useRouter();
  return useAction(async (memberIds: string[]) => {
    const conversation = await api<ConversationResponse>(`/organizations/${org.id}/direct`, { method: "POST", body: { memberIds } });
    router.push(`/w/${org.slug}/c/${conversation.id}`);
  }, [["org", org.id, "conversations"]]);
}

export function NewMessageDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const start = useStartConversation();
  return (
    <Dialog open={open} title="New message" onClose={onClose}>
      {open && (
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          await start.mutateAsync(selected).then(() => { setSelected([]); onClose(); }, () => {});
        }}>
          {start.isError && <Alert>{errorMessage(start.error)}</Alert>}
          <PeoplePicker selected={selected} onChange={(ids) => setSelected(ids.slice(0, 8))} />
          <Button type="submit" disabled={!selected.length || start.isPending}>{selected.length > 1 ? "Start group conversation" : "Start conversation"}</Button>
        </form>
      )}
    </Dialog>
  );
}

export function NewChannelDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { org, can } = useWorkspace();
  const router = useRouter();
  const departments = useDepartments(org.id, open && can("member.view"));
  const [form, setForm] = useState({ name: "", type: "PUBLIC" as ChannelKind, description: "", departmentId: "" });
  const create = useAction(async () => {
    const { departmentId, description, ...rest } = form;
    const created = await api<ConversationResponse>(`/organizations/${org.id}/channels`, {
      method: "POST", body: { ...rest, description: description || null, departmentId: rest.type === "DEPARTMENT" ? departmentId : null },
    });
    setForm({ name: "", type: "PUBLIC", description: "", departmentId: "" });
    onClose();
    router.push(`/w/${org.slug}/c/${created.id}`);
  }, [["org", org.id, "conversations"], ["org", org.id, "channels"]]);
  const types: [ChannelKind, string][] = [
    ["PUBLIC", "Public — anyone can find and join"],
    ["PRIVATE", "Private — invited people only"],
    ["RESTRICTED", "Restricted — only managers can add people"],
    ...(departments.data?.length ? [["DEPARTMENT", "Department — for one department"] as [ChannelKind, string]] : []),
    ...(can("announcement.publish") ? [["ANNOUNCEMENT", "Announcement — only publishers post"] as [ChannelKind, string]] : []),
  ];
  return (
    <Dialog open={open} title="New channel" onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
        <Input label="Channel name" required maxLength={40} placeholder="product-updates" value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase().replace(/\s+/g, "-") })} />
        <Select label="Who can join" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as ChannelKind })}>
          {types.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </Select>
        {form.type === "DEPARTMENT" && (
          <Select label="Department" required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
            <option value="">Choose…</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        )}
        <Input label="Description (optional)" maxLength={250} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <Button type="submit" disabled={create.isPending}>Create channel</Button>
      </form>
    </Dialog>
  );
}
