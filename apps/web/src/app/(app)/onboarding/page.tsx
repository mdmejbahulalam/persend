"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ORGANIZATION_SIZES, slug as slugSchema, type MeResponse } from "@persend/shared";
import { Alert, Button, Input, Loading, Select, Textarea } from "@persend/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { DepartmentsEditor, ImageUpload, InviteForm } from "../../../components/forms";
import { Logo } from "../../../components/logo";
import { SessionGate } from "../../../components/session-gate";
import { api, errorMessage } from "../../../lib/api";
import { useAction } from "../../../lib/queries";

const slugify = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
const STEPS = ["Organization", "Logo", "Departments", "Invite"];

function PendingInvitations() {
  const router = useRouter();
  const client = useQueryClient();
  const pending = useQuery({ queryKey: ["me", "invitations"], queryFn: () => api<{ id: string; organization: string; role: string }[]>("/me/invitations") });
  const accept = useAction(async (id: string) => {
    const { slug } = await api<{ slug: string }>(`/me/invitations/${id}/accept`, { method: "POST" });
    await client.invalidateQueries({ queryKey: ["me"] });
    router.replace(`/w/${slug}`);
  });
  if (!pending.data?.length) return null;
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-surface p-4">
      <h2 className="text-[15px] font-semibold">You've been invited</h2>
      {accept.isError && <Alert>{errorMessage(accept.error)}</Alert>}
      {pending.data.map((i) => (
        <div key={i.id} className="flex items-center justify-between gap-2 text-[13px]">
          <span><strong>{i.organization}</strong> · {i.role}</span>
          <Button size="sm" onClick={() => accept.mutate(i.id)}>Join</Button>
        </div>
      ))}
    </section>
  );
}

function CreateOrganization({ onCreated }: { onCreated: (slug: string) => void }) {
  const [form, setForm] = useState({ name: "", slug: "", description: "", sizeRange: "1-10" });
  const [slugEdited, setSlugEdited] = useState(false);
  const validSlug = slugSchema.safeParse(form.slug).success;
  const availability = useQuery({
    queryKey: ["slug", form.slug], enabled: validSlug,
    queryFn: () => api<{ available: boolean }>(`/organizations/slug-availability?slug=${form.slug}`),
  });
  const create = useAction(async () => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    await api("/organizations", { method: "POST", body: { ...form, timeZone } });
    onCreated(form.slug);
  }, [["me"]]);
  const taken = validSlug && availability.data?.available === false;

  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      {create.isError && <Alert>{errorMessage(create.error)}</Alert>}
      <Input label="Organization name" required minLength={2} maxLength={80} value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value, ...(!slugEdited && { slug: slugify(e.target.value) }) })} />
      <Input label="Workspace URL" required value={form.slug}
        hint={validSlug && availability.data?.available ? `persend/w/${form.slug} is available` : "3–48 lowercase letters, numbers or hyphens."}
        error={taken ? "That URL is taken" : form.slug && !validSlug ? "3–48 lowercase letters, numbers or hyphens" : undefined}
        onChange={(e) => { setSlugEdited(true); setForm({ ...form, slug: e.target.value.toLowerCase() }); }} />
      <Textarea label="What does your organization do? (optional)" maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      <Select label="Organization size" value={form.sizeRange} onChange={(e) => setForm({ ...form, sizeRange: e.target.value })}>
        {ORGANIZATION_SIZES.map((s) => <option key={s} value={s}>{s} people</option>)}
      </Select>
      <Button type="submit" disabled={create.isPending || !validSlug || taken}>{create.isPending ? "Creating…" : "Create workspace"}</Button>
    </form>
  );
}

function Wizard({ me }: { me: MeResponse }) {
  const router = useRouter();
  const params = useSearchParams();
  const organization = me.organizations.find((o) => o.slug === params.get("org"));
  const step = organization ? Math.min(3, Math.max(1, Number(params.get("step")) || 1)) : 0;
  const go = (slug: string, next: number) => (next > 3 ? router.push(`/w/${slug}`) : router.push(`/onboarding?org=${slug}&step=${next}`));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col gap-5 px-4 py-10">
      <Logo />
      <ol className="flex gap-2" aria-label="Progress">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} className="flex flex-1 flex-col gap-1">
            <span className={`h-1 rounded-full ${i <= step ? "bg-primary" : "bg-border"}`} />
            <span className={`text-xs ${i === step ? "font-medium" : "text-muted"}`}>{label}</span>
          </li>
        ))}
      </ol>
      {step === 0 && <PendingInvitations />}
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6">
        <h1 className="text-xl font-semibold">{["Set up your organization", "Add your logo", "Create departments", "Invite your colleagues"][step]}</h1>
        {!organization ? (
          <CreateOrganization onCreated={(slug) => go(slug, 1)} />
        ) : (
          <>
            {step === 1 && <ImageUpload label="Organization logo" endpoint={`/organizations/${organization.id}/logo`} invalidate={[["me"], ["org", organization.id]]} />}
            {step === 2 && <DepartmentsEditor orgId={organization.id} />}
            {step === 3 && <InviteForm orgId={organization.id} />}
            <Button variant="secondary" onClick={() => go(organization.slug, step + 1)}>{step === 3 ? "Enter workspace" : "Continue"}</Button>
          </>
        )}
      </section>
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><SessionGate>{(me) => <Wizard me={me} />}</SessionGate></Suspense>;
}
