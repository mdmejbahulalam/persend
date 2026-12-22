"use client";
import { Alert, Button, Input } from "@persend/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { AuthCard } from "./auth-card";

/** Shared by the two emailed-link screens: both need the token and a password. */
export function TokenForm({ title, subtitle, endpoint, field, action, done, autoComplete }: {
  title: string; subtitle: string; endpoint: string; field: string; action: string; done: string; autoComplete: string;
}) {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; error?: unknown }>({});

  if (state.ok) {
    return <AuthCard title={done}><Link href="/login" className="text-[13px] text-secondary">Continue to sign in</Link></AuthCard>;
  }
  return (
    <AuthCard title={title} subtitle={subtitle}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setState({ busy: true });
          try {
            await api(endpoint, { method: "POST", body: { token, password } });
            setState({ ok: true });
          } catch (error) {
            setState({ error });
          }
        }}
      >
        {!token && <Alert>This link is incomplete. Open it again from your email.</Alert>}
        {Boolean(state.error) && <Alert>{errorMessage(state.error)}</Alert>}
        <Input label={field} type="password" autoComplete={autoComplete} required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" disabled={!token || state.busy}>{action}</Button>
      </form>
    </AuthCard>
  );
}
