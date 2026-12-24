"use client";
import { useQuery } from "@tanstack/react-query";
import type { ApiKeyResponse, SecurityResponse, WebhookResponse } from "@persend/shared";
import { Alert, Button, Input, Loading } from "@persend/ui";
import { useState } from "react";
import { ScimCard } from "./collaboration-settings";
import { api, errorMessage } from "../lib/api";
import { useAction } from "../lib/queries";
import { Card } from "./settings-tabs";
import { useWorkspace } from "./workspace";

const Check = ({ label, ...props }: { label: string } & React.ComponentProps<"input">) => (
  <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" {...props} />{label}</label>
);
const Failure = ({ of }: { of: { error: unknown }[] }) => {
  const failed = of.find((m) => m.error);
  return failed ? <Alert>{errorMessage(failed.error)}</Alert> : null;
};

function SingleSignOn({ base, data, refresh }: { base: string; data: SecurityResponse; refresh: unknown[][] }) {
  const [form, setForm] = useState({ issuer: data.sso?.issuer ?? "", clientId: data.sso?.clientId ?? "", clientSecret: "", autoJoin: data.sso?.autoJoin ?? false });
  const [domain, setDomain] = useState("");
  const save = useAction(async () => { await api(`${base}/security/sso`, { method: "PUT", body: form }); setForm((f) => ({ ...f, clientSecret: "" })); }, refresh);
  const remove = useAction(() => api(`${base}/security/sso`, { method: "DELETE" }), refresh);
  const add = useAction(async () => { await api(`${base}/security/domains`, { method: "POST", body: { domain } }); setDomain(""); }, refresh);
  const verify = useAction((id: string) => api(`${base}/security/domains/${id}/verify`, { method: "POST" }), refresh);
  const drop = useAction((id: string) => api(`${base}/security/domains/${id}`, { method: "DELETE" }), refresh);
  const set = (key: "issuer" | "clientId" | "clientSecret") => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  return (
    <Card title="Single sign-on" description="Sign in through your identity provider (OpenID Connect), for people on domains you have verified.">
      <Failure of={[save, remove, add, verify, drop]} />
      <ul className="divide-y divide-border">
        {data.domains.map((d) => (
          <li key={d.id} className="flex flex-col gap-1 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-[14px] font-medium">{d.domain} <span className={`text-xs ${d.verified ? "text-success" : "text-muted"}`}>{d.verified ? "Verified" : "Not verified"}</span></span>
              {!d.verified && <Button size="sm" variant="secondary" onClick={() => verify.mutate(d.id)}>Check record</Button>}
              <Button size="sm" variant="ghost" aria-label={`Remove ${d.domain}`} onClick={() => confirm(`Remove ${d.domain}? People on it can no longer use single sign-on.`) && drop.mutate(d.id)}>Remove</Button>
            </div>
            {!d.verified && <p className="break-all text-xs text-muted">Add a DNS TXT record named <code>{d.recordName}</code> with the value <code>{d.recordValue}</code></p>}
          </li>
        ))}
      </ul>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <div className="flex-1"><Input label="Email domain" placeholder="example.com" required value={domain} onChange={(e) => setDomain(e.target.value)} /></div>
        <Button type="submit" variant="secondary">Add domain</Button>
      </form>
      <form className="flex flex-col gap-3 border-t border-border pt-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Input label="Issuer address" type="url" required placeholder="https://login.example.com" value={form.issuer} onChange={set("issuer")} />
        <Input label="Client ID" required value={form.clientId} onChange={set("clientId")} />
        <Input label="Client secret" type="password" autoComplete="off" required={!data.sso} hint={data.sso ? "Leave empty to keep the current one." : undefined} value={form.clientSecret} onChange={set("clientSecret")} />
        <Check label="Add anyone from a verified domain as a member when they first sign in" checked={form.autoJoin} onChange={(e) => setForm({ ...form, autoJoin: e.target.checked })} />
        {data.sso && <p className="break-all text-xs text-muted">Redirect address for your provider: <code>{data.sso.callbackUrl}</code></p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>Save single sign-on</Button>
          {data.sso && <Button variant="ghost" onClick={() => confirm("Turn off single sign-on?") && remove.mutate()}>Turn off</Button>}
          {save.isSuccess && <span role="status" className="self-center text-xs text-success">Saved</span>}
        </div>
      </form>
    </Card>
  );
}

function Retention({ base, data, refresh }: { base: string; data: SecurityResponse; refresh: unknown[][] }) {
  const [form, setForm] = useState({ messages: data.retention.messageRetentionDays?.toString() ?? "", files: data.retention.fileRetentionDays?.toString() ?? "" });
  const save = useAction(() => api(`${base}/security/retention`, {
    method: "PUT", body: { messageRetentionDays: form.messages ? Number(form.messages) : null, fileRetentionDays: form.files ? Number(form.files) : null },
  }), refresh);
  const field = (label: string, key: "messages" | "files") => (
    <Input label={label} type="number" min={1} max={3650} placeholder="Keep forever" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
  );
  return (
    <Card title="Data retention" description="Older content is removed automatically, within an hour. This can't be undone.">
      <Failure of={[save]} />
      <form className="flex flex-col gap-3" onSubmit={(e) => {
        e.preventDefault();
        if ((!form.messages && !form.files) || confirm("Content older than this will be permanently removed. Continue?")) save.mutate();
      }}>
        {field("Delete messages after (days)", "messages")}
        {field("Delete files after (days)", "files")}
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={save.isPending}>Save retention</Button>
          {save.isSuccess && <span role="status" className="text-xs text-success">Saved</span>}
        </div>
      </form>
    </Card>
  );
}

export function SecurityTab() {
  const { org, can } = useWorkspace();
  const base = `/organizations/${org.id}`;
  const key = ["org", org.id, "security"];
  const allowed = can("security.manage");
  const security = useQuery({ queryKey: key, enabled: allowed, queryFn: () => api<SecurityResponse>(`${base}/security`) });
  const [picked, setPicked] = useState<SecurityResponse["policy"] | null>(null);
  const policy = useAction((body: SecurityResponse["policy"]) => api(`${base}/security/policy`, { method: "PUT", body }), [key]);
  // Set in the click itself, so the box never flickers back while saving; a refusal puts it back.
  const choose = (next: SecurityResponse["policy"]) => { setPicked(next); policy.mutate(next, { onSettled: () => setPicked(null) }); };
  // Renews the session first: a plain download link can't do that itself.
  const download = useAction(async () => { await api("/me"); location.assign(`/api/v1${base}/export`); });
  const data = security.data;
  const shown = picked ?? data?.policy;

  return (
    <>
      {allowed && security.isPending && <Loading />}
      {security.isError && <Alert>{errorMessage(security.error)}</Alert>}
      {data && shown && (
        <>
          <Card title="Sign-in requirements">
            <Failure of={[policy]} />
            <Check label="Require two-factor sign-in for everyone" checked={shown.requireTwoFactor} onChange={(e) => choose({ ...shown, requireTwoFactor: e.target.checked })} />
            <Check label="Require single sign-on (owners can still use a password)" checked={shown.requireSso} onChange={(e) => choose({ ...shown, requireSso: e.target.checked })} />
          </Card>
          <SingleSignOn base={base} data={data} refresh={[key]} />
          <ScimCard />
          <Retention base={base} data={data} refresh={[key]} />
        </>
      )}
      {can("organization.export") && (
        <Card title="Export data" description="People, public channels and their messages, projects, tasks, announcements and a file list. Private channels and direct messages are not included.">
          <Failure of={[download]} />
          <Button variant="secondary" className="self-start" onClick={() => download.mutate()}>Download export</Button>
        </Card>
      )}
    </>
  );
}

function Once({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <p className="text-[13px]">{label} Copy it now; it is not shown again.</p>
      <code className="break-all text-[13px]" data-testid="secret">{value}</code>
      <Button size="sm" variant="secondary" className="self-start" onClick={onDone}>Done</Button>
    </div>
  );
}

export function IntegrationsTab() {
  const { org } = useWorkspace();
  const base = `/organizations/${org.id}`;
  const keysKey = ["org", org.id, "api-keys"];
  const hooksKey = ["org", org.id, "webhooks"];
  const keys = useQuery({ queryKey: keysKey, queryFn: () => api<ApiKeyResponse[]>(`${base}/api-keys`) });
  const hooks = useQuery({ queryKey: hooksKey, queryFn: () => api<WebhookResponse[]>(`${base}/webhooks`) });
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const createKey = useAction(async () => { setNewKey((await api<{ key: string }>(`${base}/api-keys`, { method: "POST", body: { name } })).key); setName(""); }, [keysKey]);
  const revoke = useAction((id: string) => api(`${base}/api-keys/${id}`, { method: "DELETE" }), [keysKey]);
  const addHook = useAction(async () => { setSecret((await api<{ secret: string }>(`${base}/webhooks`, { method: "POST", body: { url } })).secret); setUrl(""); }, [hooksKey]);
  const toggle = useAction((h: WebhookResponse) => api(`${base}/webhooks/${h.id}`, { method: "PATCH", body: { url: h.url, enabled: !h.enabled } }), [hooksKey]);
  const removeHook = useAction((id: string) => api(`${base}/webhooks/${id}`, { method: "DELETE" }), [hooksKey]);

  return (
    <>
      <Card title="API keys" description="Read-only access to members, public channels, their messages and tasks. Send as a Bearer token to /api/v1/external/…">
        <Failure of={[keys, createKey, revoke]} />
        {newKey && <Once label="Your new API key." value={newKey} onDone={() => setNewKey(null)} />}
        <ul className="divide-y divide-border">
          {keys.data?.map((k) => (
            <li key={k.id} className="flex items-center gap-2 py-2 text-[14px]">
              <span className="min-w-0 flex-1 truncate">{k.name} <span className="text-xs text-muted">{k.prefix}… · {k.lastUsedAt ? `last used ${new Date(k.lastUsedAt).toLocaleDateString()}` : "never used"}</span></span>
              <Button size="sm" variant="ghost" className="text-danger" aria-label={`Revoke ${k.name}`} onClick={() => confirm(`Revoke ${k.name}? Anything using it stops working.`) && revoke.mutate(k.id)}>Revoke</Button>
            </li>
          ))}
        </ul>
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); createKey.mutate(); }}>
          <div className="flex-1"><Input label="Key name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <Button type="submit" variant="secondary">Create key</Button>
        </form>
      </Card>
      <Card title="Webhooks" description="PerSend posts to your address when something happens that everyone in the organization can see. Each request is signed with the webhook's secret.">
        <Failure of={[hooks, addHook, toggle, removeHook]} />
        {secret && <Once label="Your signing secret." value={secret} onDone={() => setSecret(null)} />}
        <ul className="divide-y divide-border">
          {hooks.data?.map((h) => (
            <li key={h.id} className="flex flex-col gap-1 py-2">
              <div className="flex flex-wrap items-center gap-2 text-[14px]">
                <span className="min-w-0 flex-1 truncate">{h.url}{!h.enabled && <span className="ml-2 text-xs text-muted">Off</span>}</span>
                <Button size="sm" variant="secondary" onClick={() => toggle.mutate(h)}>{h.enabled ? "Turn off" : "Turn on"}</Button>
                <Button size="sm" variant="ghost" className="text-danger" onClick={() => confirm("Remove this webhook?") && removeHook.mutate(h.id)}>Remove</Button>
              </div>
              {h.deliveries.map((d) => <p key={d.id} className="text-xs text-muted">{d.eventType} · {d.status.toLowerCase()}{d.responseStatus !== null && ` (${d.responseStatus})`} · {new Date(d.createdAt).toLocaleString()}</p>)}
            </li>
          ))}
        </ul>
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); addHook.mutate(); }}>
          <div className="flex-1"><Input label="Endpoint address" type="url" required placeholder="https://example.com/hooks/persend" value={url} onChange={(e) => setUrl(e.target.value)} /></div>
          <Button type="submit" variant="secondary">Add webhook</Button>
        </form>
      </Card>
    </>
  );
}
