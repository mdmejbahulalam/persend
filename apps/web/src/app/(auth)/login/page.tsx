"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { loginInput, type MeResponse } from "@persend/shared";
import { Alert, Button, Input } from "@persend/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { AuthCard } from "../../../components/auth-card";
import { api, ApiError, errorMessage, safeNext } from "../../../lib/api";

const SSO_PROBLEMS: Record<string, string> = {
  unavailable: "Single sign-on isn't set up for that email address.",
  failed: "Single sign-on didn't work. Try again or ask your administrator.",
  domain: "Your identity provider signed you in with an address outside this organization's domains.",
  refused: "Your account can't join this organization this way. Ask for an invitation.",
};

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const client = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [resent, setResent] = useState(false);
  const sso = params.get("sso");
  const [needsCode, setNeedsCode] = useState(sso === "code");
  const [code, setCode] = useState("");
  const { register, handleSubmit, getValues, formState } = useForm({
    resolver: zodResolver(loginInput), defaultValues: { email: params.get("email") ?? "", password: "" },
  });
  const unverified = error instanceof ApiError && error.code === "EMAIL_NOT_VERIFIED";

  const enter = async () => {
    client.clear();
    const me = await api<MeResponse>("/me");
    const first = me.organizations[0];
    router.replace(safeNext(params.get("next")) ?? (first ? `/w/${first.slug}` : "/onboarding"));
  };
  // Someone already signed in (the desktop app opens here) goes straight on.
  useEffect(() => {
    if (sso === "code") return;
    api<MeResponse>("/me").then((me) => {
      const first = me.organizations[0];
      router.replace(safeNext(params.get("next")) ?? (first ? `/w/${first.slug}` : "/onboarding"));
    }).catch(() => {});
  }, [sso, params, router]);
  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api("/auth/login", { method: "POST", body: { ...values, ...(code && { code }) } });
      await enter();
    } catch (e) {
      if (e instanceof ApiError && e.code === "TWO_FACTOR_REQUIRED") setNeedsCode(true);
      else setError(e);
    }
  });
  const codeField = <Input label="Authentication code" inputMode="numeric" autoComplete="one-time-code" autoFocus required hint="From your authenticator app, or a recovery code." value={code} onChange={(e) => setCode(e.target.value)} />;

  // Back from the identity provider, with the second factor still to give.
  if (sso === "code") {
    return (
      <AuthCard title="One more step">
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            const { slug } = await api<{ slug: string }>("/auth/sso/two-factor", { method: "POST", body: { code } });
            client.clear();
            router.replace(`/w/${slug}`);
          } catch (failure) {
            setError(failure);
          }
        }}>
          {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
          {codeField}
          <Button type="submit">Continue</Button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Sign in" subtitle={<>New to PerSend? <Link className="text-secondary" href="/register">Create an account</Link></>}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        {sso && SSO_PROBLEMS[sso] && <Alert>{SSO_PROBLEMS[sso]}</Alert>}
        {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
        {unverified && (resent
          ? <Alert tone="success">Confirmation email sent.</Alert>
          : <Button variant="secondary" onClick={async () => { await api("/auth/resend-verification", { method: "POST", body: { email: getValues("email") } }); setResent(true); }}>Resend confirmation email</Button>)}
        <Input label="Email" type="email" autoComplete="email" error={formState.errors.email?.message} {...register("email")} />
        <Input label="Password" type="password" autoComplete="current-password" error={formState.errors.password && "Enter your password"} {...register("password")} />
        {needsCode && codeField}
        <Link href="/forgot-password" className="self-end text-xs text-secondary">Forgot password?</Link>
        <Button type="submit" disabled={formState.isSubmitting}>{formState.isSubmitting ? "Signing in…" : "Sign in"}</Button>
        <Button variant="secondary" onClick={() => {
          const email = getValues("email");
          if (!email.includes("@")) return setError(new ApiError(400, "EMAIL_NEEDED", "Enter your work email first"));
          location.assign(`/api/v1/auth/sso/start?email=${encodeURIComponent(email)}`);
        }}>Sign in with single sign-on</Button>
      </form>
    </AuthCard>
  );
}

export default function Page() {
  return <Suspense><LoginForm /></Suspense>;
}
