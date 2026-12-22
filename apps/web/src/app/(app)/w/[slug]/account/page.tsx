"use client";
import { useQuery } from "@tanstack/react-query";
import type { LoginEventResponse, SessionResponse } from "@persend/shared";
import { Alert, Button, Input, Select, Textarea } from "@persend/ui";
import { useState } from "react";
import { ImageUpload } from "../../../../../components/forms";
import { Card } from "../../../../../components/settings-tabs";
import { TwoFactorCard } from "../../../../../components/two-factor";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction } from "../../../../../lib/queries";

const when = (iso: string) => new Date(iso).toLocaleString();

function ProfileForm() {
  const { me } = useWorkspace();
  const [form, setForm] = useState({ fullName: me.user.fullName, phone: me.user.phone ?? "", timeZone: me.user.timeZone, about: me.user.about ?? "" });
  const save = useAction(() => api("/me/profile", { method: "PATCH", body: form }), [["me"], ["org"]]);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  return (
    <Card title="Profile" description="Visible to people in your organizations.">
      <ImageUpload label="Profile photo" endpoint="/me/avatar" invalidate={[["me"], ["org"]]} />
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        {save.isSuccess && <Alert tone="success">Profile saved.</Alert>}
        <Input label="Full name" required value={form.fullName} onChange={set("fullName")} />
        <Input label="Phone (optional)" value={form.phone} onChange={set("phone")} />
        <Select label="Time zone" value={form.timeZone} onChange={set("timeZone")}>
          {[...new Set([form.timeZone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => <option key={z}>{z}</option>)}
        </Select>
        <Textarea label="About" maxLength={500} value={form.about} onChange={set("about")} />
        <Button type="submit" className="self-start" disabled={save.isPending}>Save profile</Button>
      </form>
    </Card>
  );
}

function Security() {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "" });
  const change = useAction(async () => {
    await api("/me/password", { method: "POST", body: form });
    setForm({ currentPassword: "", newPassword: "" });
  }, [["me", "sessions"]]);
  const sessions = useQuery({ queryKey: ["me", "sessions"], queryFn: () => api<SessionResponse[]>("/me/sessions") });
  const history = useQuery({ queryKey: ["me", "history"], queryFn: () => api<LoginEventResponse[]>("/me/login-history") });
  const revoke = useAction((id: string) => api(`/me/sessions/${id}`, { method: "DELETE" }), [["me", "sessions"]]);
  return (
    <>
      <Card title="Password" description="Changing it signs out your other devices.">
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); change.mutate(); }}>
          {change.isError && <Alert>{errorMessage(change.error)}</Alert>}
          {change.isSuccess && <Alert tone="success">Password changed.</Alert>}
          <Input label="Current password" type="password" autoComplete="current-password" required value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
          <Input label="New password" type="password" autoComplete="new-password" required minLength={10} value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
          <Button type="submit" className="self-start" disabled={change.isPending}>Change password</Button>
        </form>
      </Card>
      <Card title="Signed-in devices">
        {sessions.isError && <Alert>{errorMessage(sessions.error)}</Alert>}
        <ul className="divide-y divide-border">
          {sessions.data?.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-[13px]">{s.userAgent ?? "Unknown device"}</span>
                <span className="block text-xs text-muted">{s.ipAddress} · last used {when(s.lastUsedAt)}</span>
              </span>
              {s.current ? <span className="shrink-0 text-xs text-success">This device</span> : <Button variant="secondary" size="sm" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Recent sign-in attempts">
        <ul className="divide-y divide-border text-[13px]">
          {history.data?.map((e) => (
            <li key={e.id} className="flex justify-between gap-3 py-1.5">
              <span className={e.success ? "" : "text-danger"}>{e.success ? "Signed in" : "Failed attempt"}</span>
              <span className="text-xs text-muted">{e.ipAddress} · {when(e.createdAt)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

export default function Account() {
  return (
    <Page title="Account settings">
      <div className="mx-auto flex max-w-2xl flex-col gap-4"><ProfileForm /><TwoFactorCard /><Security /></div>
    </Page>
  );
}
