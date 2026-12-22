"use client";
import { Alert, Button, Input, Textarea } from "@persend/ui";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../../../lib/api";

export default function Page() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [form, setForm] = useState({ name: "", email: "", message: "" });
  const [state, setState] = useState<{ busy?: boolean; sent?: boolean; error?: unknown }>({});
  useEffect(() => {
    api<{ contactEnabled: boolean }>("/public-config").then((c) => setEnabled(c.contactEnabled), () => setEnabled(false));
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-5 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Contact</h1>
      {enabled === null && <p className="text-[14px] text-muted">Loading…</p>}
      {enabled === false && <Alert tone="info">Our contact form isn&apos;t open yet.</Alert>}
      {state.sent && <Alert tone="success">Thanks — your message has been sent.</Alert>}
      {enabled && !state.sent && (
        <form
          className="flex flex-col gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setState({ busy: true });
            try {
              await api("/contact", { method: "POST", body: form });
              setState({ sent: true });
            } catch (error) {
              setState({ error });
            }
          }}
        >
          {Boolean(state.error) && <Alert>{errorMessage(state.error)}</Alert>}
          <Input label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Textarea label="Message" required minLength={10} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          <Button type="submit" disabled={state.busy}>Send message</Button>
        </form>
      )}
    </div>
  );
}
