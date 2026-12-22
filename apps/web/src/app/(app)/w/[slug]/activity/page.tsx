"use client";
import { useQuery } from "@tanstack/react-query";
import type { NotificationPreferenceResponse } from "@persend/shared";
import { Alert, Button, EmptyState, Input, Loading, Select } from "@persend/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Card } from "../../../../../components/settings-tabs";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction } from "../../../../../lib/queries";
import { playSound, setSoundEnabled, soundEnabled, unlockSound } from "../../../../../lib/sound";
import { useNotifications } from "../../../../../lib/workplace";

function Preferences({ initial }: { initial: NotificationPreferenceResponse }) {
  const { org } = useWorkspace();
  const [form, setForm] = useState(initial);
  const [blocked, setBlocked] = useState(false);
  const [sound, setSound] = useState(soundEnabled);
  const save = useAction(() => api(`/organizations/${org.id}/notification-preferences`, {
    method: "PUT",
    body: { ...form, dndTimeZone: form.dndStart ? Intl.DateTimeFormat().resolvedOptions().timeZone : null },
  }), [["org", org.id, "preferences"]]);

  async function browser(enabled: boolean) {
    setBlocked(false);
    if (enabled && (!("Notification" in window) || (await Notification.requestPermission()) !== "granted")) return setBlocked(true);
    setForm((f) => ({ ...f, browserEnabled: enabled }));
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
      {save.isSuccess && <Alert tone="success">Preferences saved.</Alert>}
      {blocked && <Alert>Your browser is blocking notifications for this site.</Alert>}
      <Select label="Notify me about channel messages" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value as typeof form.level })}>
        <option value="ALL">Every message</option>
        <option value="MENTIONS">Mentions and replies</option>
        <option value="NONE">Nothing</option>
      </Select>
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={form.emailEnabled} onChange={(e) => setForm({ ...form, emailEnabled: e.target.checked })} />
        Email me about mentions, direct messages and announcements when I'm offline
      </label>
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={form.browserEnabled} onChange={(e) => void browser(e.target.checked)} />
        Show browser notifications while PerSend is open in the background
      </label>
      {/* Kept on this device and applied at once, so it is not part of the saved form. */}
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={sound} onChange={(e) => {
          setSound(e.target.checked);
          setSoundEnabled(e.target.checked);
          if (e.target.checked) { unlockSound(); playSound(); }
        }} />
        Play a sound for new notifications on this device
      </label>
      <div className="flex flex-wrap gap-3">
        <Input label="Quiet from" type="time" value={form.dndStart ?? ""} onChange={(e) => setForm({ ...form, dndStart: e.target.value || null })} />
        <Input label="Quiet until" type="time" value={form.dndEnd ?? ""} onChange={(e) => setForm({ ...form, dndEnd: e.target.value || null })} />
      </div>
      <Button type="submit" className="self-start" disabled={save.isPending}>Save preferences</Button>
    </form>
  );
}

export default function Activity() {
  const { org } = useWorkspace();
  const router = useRouter();
  const notifications = useNotifications(org.id);
  const preferences = useQuery({ queryKey: ["org", org.id, "preferences"], queryFn: () => api<NotificationPreferenceResponse>(`/organizations/${org.id}/notification-preferences`) });
  const read = useAction((ids?: string[]) => api(`/organizations/${org.id}/notifications/read`, { method: "POST", body: ids ? { ids } : {} }), [["org", org.id, "notifications"]]);

  return (
    <Page title="Activity" actions={(notifications.data?.unread ?? 0) > 0 && <Button variant="secondary" size="sm" onClick={() => read.mutate(undefined)}>Mark all read</Button>}>
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        {notifications.isPending && <Loading />}
        {notifications.isError && <Alert>{errorMessage(notifications.error)}</Alert>}
        {notifications.data?.data.length === 0 && <EmptyState title="Nothing yet">Mentions, replies and announcements show up here.</EmptyState>}
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface empty:hidden">
          {notifications.data?.data.map((n) => (
            <li key={n.id}>
              <button className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-sidebar"
                onClick={() => { if (!n.readAt) read.mutate([n.id]); router.push(n.link); }}>
                <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "" : "bg-primary"}`} aria-label={n.readAt ? undefined : "Unread"} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium">{n.title}</span>
                  {n.preview && <span className="block truncate text-[13px] text-muted">{n.preview}</span>}
                  <span className="block text-xs text-muted">{new Date(n.createdAt).toLocaleString()}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <Card title="Notification preferences">
          {preferences.data ? <Preferences initial={preferences.data} /> : preferences.isError ? <Alert>{errorMessage(preferences.error)}</Alert> : <Loading />}
        </Card>
      </div>
    </Page>
  );
}
