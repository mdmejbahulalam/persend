"use client";
import { useQuery } from "@tanstack/react-query";
import { type IncomingWebhookResponse, type MemberResponse } from "@persend/shared";
import { Alert, Button, Input, Loading } from "@persend/ui";
import { useRef, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { emojiUrl, useEmojis } from "../lib/collaboration";
import { useAction } from "../lib/queries";
import { Card } from "./settings-tabs";
import { useWorkspace } from "./workspace";

const failure = (...actions: { error: unknown }[]) => {
  const error = actions.find((a) => a.error)?.error;
  return error ? <Alert>{errorMessage(error)}</Alert> : null;
};

/** The workspace's own emoji. */
export function CustomEmoji() {
  const { org } = useWorkspace();
  const emojis = useEmojis(org.id);
  const [name, setName] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const keys = [["org", org.id, "emojis"]];
  const add = useAction(async () => {
    const form = new FormData();
    form.set("name", name.replace(/:/g, ""));
    form.set("file", file.current!.files![0]!);
    await api(`/organizations/${org.id}/emojis`, { method: "POST", body: form });
    setName("");
    file.current!.value = "";
  }, keys);
  const remove = useAction((id: string) => api(`/organizations/${org.id}/emojis/${id}`, { method: "DELETE" }), keys);
  return (
    <Card title="Custom emoji" description="Anyone in the workspace can use these in messages and reactions. PNG, JPEG, GIF or WebP.">
      {failure(add, remove)}
      {emojis.isPending && <Loading />}
      {emojis.data?.length === 0 && <p className="text-[13px] text-muted">None yet.</p>}
      <ul className="divide-y divide-border">
        {emojis.data?.map((e) => (
          <li key={e.id} className="flex items-center gap-3 py-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- private, permission-checked image */}
            <img src={emojiUrl(org.id, e.name)} alt="" className="size-6 object-contain" />
            <span className="flex-1 text-[14px]">:{e.name}:</span>
            {e.canDelete && <Button variant="ghost" size="sm" aria-label={`Remove ${e.name}`} onClick={() => confirm(`Remove :${e.name}:?`) && remove.mutate(e.id)}>Remove</Button>}
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="min-w-40 flex-1"><Input label="Name" required pattern="[a-z0-9_\-]{2,32}" title="2 to 32 small letters, numbers, _ or -" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <label className="flex flex-col gap-1 text-[13px] font-medium">Image
          <input ref={file} type="file" required accept="image/png,image/jpeg,image/gif,image/webp" className="text-[13px] font-normal" />
        </label>
        <Button type="submit" disabled={add.isPending}>Add emoji</Button>
      </form>
    </Card>
  );
}

function Once({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <p className="text-[13px]">{label} Copy it now; it is not shown again.</p>
      <code className="break-all text-[13px]">{value}</code>
      <Button size="sm" variant="secondary" className="self-start" onClick={onDone}>Done</Button>
    </div>
  );
}

/** Addresses that let other programs post into one channel. */
export function ChannelWebhooks({ base }: { base: string }) {
  const key = ["channel-webhooks", base];
  const hooks = useQuery({ queryKey: key, queryFn: () => api<IncomingWebhookResponse[]>(`${base}/webhooks`) });
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const add = useAction(async () => {
    setUrl((await api<{ url: string }>(`${base}/webhooks`, { method: "POST", body: { name } })).url);
    setName("");
  }, [key]);
  const remove = useAction((id: string) => api(`${base}/webhooks/${id}`, { method: "DELETE" }), [key]);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-semibold">Apps and bots</h3>
      <p className="text-xs text-muted">Another program can post here by sending {'{"text": "…"}'} to a webhook address.</p>
      {failure(hooks, add, remove)}
      {url && <Once label="Webhook address." value={url} onDone={() => setUrl("")} />}
      <ul>
        {hooks.data?.map((h) => (
          <li key={h.id} className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1 truncate">{h.name}</span>
            <Button variant="ghost" size="sm" aria-label={`Remove ${h.name}`} onClick={() => confirm(`Remove ${h.name}? Its address stops working.`) && remove.mutate(h.id)}>Remove</Button>
          </li>
        ))}
      </ul>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="flex-1"><Input label="App name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <Button type="submit" variant="secondary">Add</Button>
      </form>
    </section>
  );
}

interface Scim { enabled: boolean; baseUrl: string; createdAt: string | null; lastUsedAt: string | null }

/** Lets an identity provider such as Okta or Entra ID add and remove people. */
export function ScimCard() {
  const { org } = useWorkspace();
  const base = `/organizations/${org.id}/security/scim`;
  const key = ["org", org.id, "scim"];
  const scim = useQuery({ queryKey: key, queryFn: () => api<Scim>(base) });
  const [token, setToken] = useState("");
  const create = useAction(async () => setToken((await api<{ token: string }>(base, { method: "POST" })).token), [key]);
  const remove = useAction(async () => { await api(base, { method: "DELETE" }); setToken(""); }, [key]);
  return (
    <Card title="User provisioning (SCIM)" description="Your identity provider can add and deactivate people automatically. Only addresses on your verified domains are accepted.">
      {failure(scim, create, remove)}
      {scim.data && (
        <>
          <p className="break-all text-[13px]">Address: <code>{scim.data.baseUrl}</code></p>
          <p className="text-[13px] text-muted">{scim.data.enabled
            ? `On · ${scim.data.lastUsedAt ? `last used ${new Date(scim.data.lastUsedAt).toLocaleString()}` : "not used yet"}`
            : "Off"}</p>
          {token && <Once label="Your SCIM token." value={token} onDone={() => setToken("")} />}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => (!scim.data!.enabled || confirm("Make a new token? The old one stops working.")) && create.mutate()}>
              {scim.data.enabled ? "Replace token" : "Create token"}
            </Button>
            {scim.data.enabled && <Button variant="ghost" className="text-danger" onClick={() => confirm("Turn off provisioning?") && remove.mutate()}>Turn off</Button>}
          </div>
        </>
      )}
    </Card>
  );
}

/** A guest's access can be given an end date. */
export function GuestAccess({ member }: { member: MemberResponse }) {
  const { org } = useWorkspace();
  const day = (iso: string) => iso.slice(0, 10);
  const [date, setDate] = useState(member.expiresAt ? day(member.expiresAt) : "");
  const save = useAction(
    (expiresAt: string | null) => api(`/organizations/${org.id}/members/${member.id}/expiry`, { method: "PUT", body: { expiresAt } }),
    [["org", org.id]],
  );
  return (
    <form className="flex flex-col gap-2 rounded-lg border border-border p-3" onSubmit={(e) => {
      e.preventDefault();
      // Access lasts to the end of the chosen day.
      save.mutate(new Date(`${date}T23:59:59`).toISOString());
    }}>
      {failure(save)}
      <p className="text-[13px] text-muted">{member.expiresAt ? `Guest access ends ${new Date(member.expiresAt).toLocaleDateString()}.` : "This guest's access has no end date."}</p>
      <div className="flex items-end gap-2">
        <div className="flex-1"><Input label="Access ends on" type="date" required min={day(new Date().toISOString())} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <Button type="submit" variant="secondary" disabled={save.isPending}>Set</Button>
        {member.expiresAt && <Button variant="ghost" onClick={() => { setDate(""); save.mutate(null); }}>Remove</Button>}
      </div>
    </form>
  );
}
