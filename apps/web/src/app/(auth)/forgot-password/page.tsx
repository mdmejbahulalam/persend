"use client";
import { Alert, Button, Input } from "@persend/ui";
import Link from "next/link";
import { useState } from "react";
import { AuthCard } from "../../../components/auth-card";
import { api, errorMessage } from "../../../lib/api";

export default function Page() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a link.">
      {sent ? (
        <Alert tone="success">If an account exists for that address, a reset link is on its way.</Alert>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setError(null);
            try {
              await api("/auth/forgot-password", { method: "POST", body: { email } });
              setSent(true);
            } catch (e) {
              setError(e);
            }
          }}
        >
          {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
          <Input label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit">Send link</Button>
        </form>
      )}
      <Link href="/login" className="text-[13px] text-secondary">Back to sign in</Link>
    </AuthCard>
  );
}
