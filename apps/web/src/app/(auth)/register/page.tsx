"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { registerInput } from "@persend/shared";
import { Alert, Button, Input } from "@persend/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useForm } from "react-hook-form";
import { AuthCard } from "../../../components/auth-card";
import { api, errorMessage } from "../../../lib/api";

function RegisterForm() {
  const params = useSearchParams();
  const router = useRouter();
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(registerInput), defaultValues: { fullName: "", email: params.get("email") ?? "", password: "" },
  });

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      const { status } = await api<{ status: "check_email" | "sign_in" }>("/auth/register", { method: "POST", body: values });
      // With email confirmation off there is nothing to wait for.
      if (status === "sign_in") router.push(`/login?email=${encodeURIComponent(values.email)}`);
      else setSent(values.email);
    } catch (e) {
      setError(e);
    }
  });

  if (sent) {
    return (
      <AuthCard title="Check your email" subtitle={`We sent a link to ${sent}. Open it to confirm your address.`}>
        <Link href="/login" className="text-[13px] text-secondary">Back to sign in</Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Create your account" subtitle={<>Already have one? <Link className="text-secondary" href="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
        <Input label="Full name" autoComplete="name" error={errors.fullName && "Enter your name"} {...register("fullName")} />
        <Input label="Work email" type="email" autoComplete="email" error={errors.email && "Enter a valid email"} {...register("email")} />
        <Input label="Password" type="password" autoComplete="new-password" hint="At least 10 characters." error={errors.password?.message} {...register("password")} />
        <Button type="submit" disabled={isSubmitting}>{isSubmitting ? "Creating…" : "Create account"}</Button>
        <p className="text-xs text-muted">By continuing you agree to the <Link className="underline" href="/terms">Terms</Link> and <Link className="underline" href="/privacy">Privacy Policy</Link>.</p>
      </form>
    </AuthCard>
  );
}

export default function Page() {
  return <Suspense><RegisterForm /></Suspense>;
}
