"use client";
import type { AdminPlan } from "@persend/shared";
import { Alert, Button, Input } from "@persend/ui";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";
import { Card } from "../settings-tabs";

const text = (n: number | null) => (n === null ? "" : String(n));
const number = (s: string) => (s.trim() === "" ? null : Number(s));
const amount = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const toCents = (s: string) => (s.trim() === "" ? null : Math.round(Number(s) * 100));

export function PlanEditor({ plan }: { plan: AdminPlan }) {
  const [form, setForm] = useState({
    name: plan.name, currency: plan.currency, monthly: amount(plan.priceMonthlyCents), yearly: amount(plan.priceYearlyCents),
    stripeMonthly: plan.stripePriceMonthlyId ?? "", stripeYearly: plan.stripePriceYearlyId ?? "", trialDays: String(plan.trialDays),
    members: text(plan.limits.members), storageGb: text(plan.limits.storageGb), projects: text(plan.limits.projects),
    meetings: plan.features.meetings, isPublic: plan.isPublic,
  });
  const save = useAction(() => api(`/platform/plans/${plan.key}`, {
    method: "PATCH",
    body: {
      name: form.name, currency: form.currency, priceMonthlyCents: toCents(form.monthly), priceYearlyCents: toCents(form.yearly),
      stripePriceMonthlyId: form.stripeMonthly.trim() || null, stripePriceYearlyId: form.stripeYearly.trim() || null,
      trialDays: Number(form.trialDays || 0), isPublic: form.isPublic,
      limits: { members: number(form.members), storageGb: number(form.storageGb), projects: number(form.projects) },
      features: { meetings: form.meetings },
    },
  }), [["platform"]]);
  const field = (label: string, key: keyof typeof form, props: object = {}) => (
    <Input label={label} value={form[key] as string} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
  );
  const count = { type: "number", min: 0, step: 1, placeholder: "Unlimited" };
  const money = { type: "number", min: 0, step: "0.01", placeholder: "Not set" };

  return (
    <Card title={`${plan.name} (${plan.key})`}>
      <form className="flex flex-col gap-3" aria-label={`${plan.key} plan`} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          {field("Name", "name", { required: true })}
          {field("Currency", "currency", { required: true, pattern: "[a-z]{3}" })}
          {field("Monthly price", "monthly", money)}
          {field("Yearly price", "yearly", money)}
          {field("Stripe monthly price ID", "stripeMonthly", { placeholder: "price_…" })}
          {field("Stripe yearly price ID", "stripeYearly", { placeholder: "price_…" })}
          {field("Trial days", "trialDays", { type: "number", min: 0, max: 90 })}
          {field("People limit", "members", count)}
          {field("Storage limit (GB)", "storageGb", count)}
          {field("Project limit", "projects", count)}
        </div>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={form.meetings} onChange={(e) => setForm({ ...form, meetings: e.target.checked })} />Meetings included</label>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={form.isPublic} onChange={(e) => setForm({ ...form, isPublic: e.target.checked })} />Shown to customers</label>
        <p className="text-xs text-muted">The prices here are what people see. Stripe charges what its price ID says, so keep them the same.</p>
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={save.isPending}>Save plan</Button>
          {save.isSuccess && <span role="status" className="text-xs text-success">Saved</span>}
        </div>
      </form>
    </Card>
  );
}
