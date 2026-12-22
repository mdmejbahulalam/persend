"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Loading } from "@persend/ui";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard } from "../../../../components/auth-card";
import { api, ApiError, errorMessage } from "../../../../lib/api";
import { useMe } from "../../../../lib/queries";

export default function Page() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const me = useMe();
  const invitation = useQuery({
    queryKey: ["invitation", token], retry: false,
    queryFn: () => api<{ organization: string; email: string; role: string }>("/invitations/lookup", { method: "POST", body: { token } }),
  });

  if (invitation.isPending || me.isPending) return <Loading />;
  if (invitation.isError) return <AuthCard title="Invitation unavailable"><Alert>{errorMessage(invitation.error)}</Alert></AuthCard>;

  const { organization, email, role } = invitation.data;
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  const query = `?email=${encodeURIComponent(email)}`;
  return (
    <AuthCard title={`Join ${organization}`} subtitle={`${email} was invited as ${role}.`}>
      {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
      {signedOut ? (
        <div className="flex flex-col gap-2">
          <Link href={`/login${query}&next=/invite/${token}`} className="rounded-md bg-primary px-3.5 py-2 text-center text-[13px] font-medium text-on-primary">Sign in to accept</Link>
          <Link href={`/register${query}`} className="rounded-md border border-border px-3.5 py-2 text-center text-[13px] font-medium">Create an account</Link>
          <p className="text-xs text-muted">After confirming your email, sign in and the invitation will be waiting.</p>
        </div>
      ) : me.data && me.data.user.email.toLowerCase() !== email.toLowerCase() ? (
        <>
          <Alert>You're signed in as {me.data.user.email}. This invitation is for {email}.</Alert>
          <Button variant="secondary" onClick={async () => { await api("/auth/logout", { method: "POST" }); await client.resetQueries(); }}>Sign out</Button>
        </>
      ) : (
        <Button onClick={async () => {
          try {
            const joined = await api<{ slug: string }>("/invitations/accept", { method: "POST", body: { token } });
            await client.invalidateQueries({ queryKey: ["me"] });
            router.replace(`/w/${joined.slug}`);
          } catch (e) {
            setError(e);
          }
        }}>Accept invitation</Button>
      )}
    </AuthCard>
  );
}
