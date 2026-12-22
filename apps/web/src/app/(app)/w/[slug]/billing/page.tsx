"use client";
import { useQuery } from "@tanstack/react-query";
import type { BillingResponse, TicketResponse } from "@persend/shared";
import { Alert, Button, Input, Loading, Textarea } from "@persend/ui";
import { useState } from "react";
import { Card } from "../../../../../components/settings-tabs";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { bytes, includes, money, price } from "../../../../../lib/money";
import { useAction } from "../../../../../lib/queries";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

function Support({ base, orgId }: { base: string; orgId: string }) {
  const tickets = useQuery({ queryKey: ["org", orgId, "support"], queryFn: () => api<TicketResponse[]>(`${base}/support`) });
  const [form, setForm] = useState({ subject: "", body: "" });
  const send = useAction(async () => { await api(`${base}/support`, { method: "POST", body: form }); setForm({ subject: "", body: "" }); }, [["org", orgId, "support"]]);
  return (
    <Card title="Support" description="Ask the people who run PerSend for help.">
      {send.isError && <Alert>{errorMessage(send.error)}</Alert>}
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
        <Input label="Subject" required minLength={3} maxLength={120} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        <Textarea label="What do you need help with?" required minLength={10} maxLength={4000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        <Button type="submit" variant="secondary" className="self-start" disabled={send.isPending}>Send request</Button>
      </form>
      <ul className="divide-y divide-border">
        {tickets.data?.map((t) => <li key={t.id} className="py-1.5 text-[14px]">{t.subject} <span className="text-xs text-muted">· {t.status.toLowerCase()} · {day(t.createdAt)}</span></li>)}
      </ul>
    </Card>
  );
}

export default function Billing() {
  const { org, can } = useWorkspace();
  const base = `/organizations/${org.id}`;
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [requested, setRequested] = useState(false);
  const allowed = can("billing.manage");
  // Changes show up when the payment provider confirms them, so look again while one is expected.
  const billing = useQuery({ queryKey: ["org", org.id, "billing"], enabled: allowed, refetchInterval: requested ? 3000 : false, queryFn: () => api<BillingResponse>(`${base}/billing`) });
  const go = useAction(async (v: { path: "checkout" | "portal"; body?: object }) => {
    const { url } = await api<{ url: string }>(`${base}/billing/${v.path}`, { method: "POST", body: v.body ?? {} });
    location.assign(url);
  });
  const ask = useAction(async (v: { path: "change" | "cancel" | "resume"; body?: object }) => {
    await api(`${base}/billing/${v.path}`, { method: "POST", body: v.body ?? {} });
    setRequested(true);
  }, [["org", org.id, "billing"]]);

  if (!allowed) return <Page title="Billing"><Alert>Only people who manage billing can see this.</Alert></Page>;
  const b = billing.data;
  const sub = b?.subscription;
  const live = sub?.managedByProvider && sub.status !== "CANCELED" && sub.status !== "INCOMPLETE";

  return (
    <Page title="Billing">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        {billing.isPending && <Loading />}
        {billing.isError && <Alert>{errorMessage(billing.error)}</Alert>}
        {(go.isError || ask.isError) && <Alert>{errorMessage(go.error ?? ask.error)}</Alert>}
        {new URLSearchParams(typeof location === "undefined" ? "" : location.search).get("checkout") === "done" && !live && (
          <Alert tone="info">Thank you. Your plan changes once the payment provider confirms it.</Alert>
        )}
        {requested && <Alert tone="info">Request sent. This page updates when the payment provider confirms it.</Alert>}
        {b && (
          <>
            <Card title={`${b.plan.name} plan`} description={includes(b.plan.limits, b.plan.features.meetings).join(" · ")}>
              <p className="text-[14px]">
                Using {b.usage.members} {b.usage.members === 1 ? "person" : "people"}, {bytes(b.usage.storageBytes)} of files and {b.usage.projects} {b.usage.projects === 1 ? "project" : "projects"}.
              </p>
              {sub && (
                <p className="text-[13px] text-muted">
                  {sub.planName}: {sub.status.toLowerCase().replace("_", " ")}
                  {sub.status === "TRIALING" && sub.trialEndsAt && ` until ${day(sub.trialEndsAt)}`}
                  {sub.currentPeriodEnd && ` · ${sub.cancelAtPeriodEnd ? "ends" : "renews"} ${day(sub.currentPeriodEnd)}`}
                </p>
              )}
              {sub?.status === "PAST_DUE" && <Alert>The last payment failed. Update your payment method.</Alert>}
              {b.paymentsAvailable && sub?.managedByProvider && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => go.mutate({ path: "portal" })}>Payment method and receipts</Button>
                  {live && (sub.cancelAtPeriodEnd
                    ? <Button variant="secondary" onClick={() => ask.mutate({ path: "resume" })}>Keep subscription</Button>
                    : <Button variant="ghost" className="text-danger" onClick={() => confirm("Cancel at the end of the period you have paid for?") && ask.mutate({ path: "cancel" })}>Cancel subscription</Button>)}
                </div>
              )}
            </Card>

            <Card title="Plans">
              {!b.paymentsAvailable && <Alert tone="info">Online payment is not set up on this server, so plans can't be bought here yet.</Alert>}
              <div className="flex gap-1" role="group" aria-label="Billing period">
                {(["month", "year"] as const).map((i) => <Button key={i} size="sm" aria-pressed={interval === i} variant={interval === i ? "primary" : "secondary"} onClick={() => setInterval(i)}>{i === "month" ? "Monthly" : "Yearly"}</Button>)}
              </div>
              <ul className="divide-y divide-border">
                {b.plans.map((p) => (
                  <li key={p.key} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium">{p.name}{p.key === b.plan.key && " (current)"}</p>
                      <p className="text-xs text-muted">{[price(p) ?? (p.key === "free" ? "No charge" : "Price not announced"), ...includes(p.limits, p.features.meetings)].join(" · ")}</p>
                    </div>
                    {b.paymentsAvailable && p.purchasable[interval] && !(p.key === b.plan.key && sub?.interval === interval) && (
                      <Button size="sm" disabled={go.isPending || ask.isPending} aria-label={`${live ? "Switch to" : "Choose"} ${p.name}`}
                        onClick={() => {
                          const body = { planKey: p.key, interval };
                          if (!live) go.mutate({ path: "checkout", body });
                          else if (confirm(`Switch to ${p.name}? The difference is charged or credited.`)) ask.mutate({ path: "change", body });
                        }}>{live ? "Switch" : "Choose"}</Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>

            <Card title="Invoices">
              {b.invoices.length === 0 ? <p className="text-[13px] text-muted">No invoices yet.</p> : (
                <ul className="divide-y divide-border">
                  {b.invoices.map((i) => (
                    <li key={i.id} className="flex flex-wrap justify-between gap-2 py-1.5 text-[14px]">
                      <span>{i.number ?? "Invoice"}{i.issuedAt && ` · ${day(i.issuedAt)}`}</span>
                      <span>{money(i.amountDueCents, i.currency)} · {i.status.toLowerCase()}
                        {i.hostedUrl && <> · <a className="text-secondary" href={i.hostedUrl} target="_blank" rel="noopener noreferrer">View</a></>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
        <Support base={base} orgId={org.id} />
      </div>
    </Page>
  );
}
