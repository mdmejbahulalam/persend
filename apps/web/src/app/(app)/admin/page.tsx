"use client";
import { useQuery } from "@tanstack/react-query";
import type {
  AdminPlan, InvoiceResponse, PlatformOrganization, PlatformOverview, PlatformSystem, PlatformUser, TicketResponse,
} from "@persend/shared";
import { TICKET_STATUSES } from "@persend/shared";
import { Alert, Button, Input, Loading, Select } from "@persend/ui";
import Link from "next/link";
import { type ReactNode, useDeferredValue, useState } from "react";
import { PlanEditor } from "../../../components/admin/plan-editor";
import { api, errorMessage } from "../../../lib/api";
import { bytes, money } from "../../../lib/money";
import { useAction, useMe } from "../../../lib/queries";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
const TABS = ["overview", "organizations", "users", "plans", "invoices", "support", "system"] as const;
const list = "divide-y divide-border rounded-xl border border-border bg-surface";
const row = "flex flex-wrap items-center gap-2 px-4 py-2 text-[14px]";

function useAdmin<T>(path: string) {
  return useQuery({ queryKey: ["platform", path], queryFn: () => api<T>(`/platform/${path}`) });
}
function Loaded<T>({ query, children }: { query: { data?: T; isError: boolean; error: unknown }; children: (data: T) => ReactNode }) {
  if (query.isError) return <Alert>{errorMessage(query.error)}</Alert>;
  return query.data === undefined ? <Loading /> : <>{children(query.data)}</>;
}
const useChange = () => useAction((v: { path: string; method?: string; body: object }) => api(`/platform/${v.path}`, { method: v.method ?? "PUT", body: v.body }), [["platform"]]);

function Overview() {
  return (
    <Loaded query={useAdmin<PlatformOverview>("overview")}>
      {(o) => (
        <dl className="grid gap-3 sm:grid-cols-3">
          {([
            ["Organizations", o.organizations.total, `${o.organizations.active} active, ${o.organizations.suspended} suspended`],
            ["Users", o.users.total, `${o.users.active30Days} active in 30 days`],
            ["Monthly recurring revenue", o.mrr.length ? o.mrr.map((m) => money(m.cents, m.currency)).join(" + ") : "—", "From online subscriptions"],
            ["New in 30 days", o.organizations.new30Days, `organizations, and ${o.users.new30Days} users`],
            ["Canceled in 30 days", o.canceled30Days, "subscriptions"],
            ["File storage", bytes(o.storageBytes), "across all organizations"],
            ["Open support requests", o.openTickets, "waiting or in progress"],
            ["Plans", o.plans.map((p) => `${p.name} ${p.organizations}`).join(" · "), "organizations on each"],
          ] as const).map(([term, value, note]) => (
            <div key={term} className="rounded-xl border border-border bg-surface p-4">
              <dt className="text-xs text-muted">{term}</dt>
              <dd className="text-lg font-semibold">{value}</dd>
              <dd className="text-xs text-muted">{note}</dd>
            </div>
          ))}
        </dl>
      )}
    </Loaded>
  );
}

function Organizations() {
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search);
  const plans = useAdmin<AdminPlan[]>("plans");
  const change = useChange();
  return (
    <>
      <Input label="Search organizations" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
      {change.isError && <Alert>{errorMessage(change.error)}</Alert>}
      <Loaded query={useAdmin<PlatformOrganization[]>(`organizations?search=${encodeURIComponent(q)}`)}>
        {(rows) => (
          <ul className={list}>
            {rows.map((o) => (
              <li key={o.id} className={row} aria-label={o.name}>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{o.name}{o.status === "SUSPENDED" && <span className="ml-2 text-xs text-danger">Suspended</span>}</p>
                  <p className="text-xs text-muted">{o.slug} · {o.members} people · {bytes(o.storageBytes)} · {o.subscriptionStatus?.toLowerCase() ?? "no subscription"} · since {day(o.createdAt)}</p>
                </div>
                <Select label="Plan" value={o.planKey} onChange={(e) => confirm(`Give ${o.name} the ${e.target.value} plan?`) && change.mutate({ path: `organizations/${o.id}/plan`, body: { planKey: e.target.value } })}>
                  {plans.data?.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
                </Select>
                <Button variant="secondary" size="sm" onClick={() => {
                  const status = o.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
                  if (confirm(status === "SUSPENDED" ? `Suspend ${o.name}? Nobody in it can use it until you reactivate it.` : `Reactivate ${o.name}?`)) change.mutate({ path: `organizations/${o.id}/status`, body: { status } });
                }}>{o.status === "SUSPENDED" ? "Reactivate" : "Suspend"}</Button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

function Users() {
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search);
  const change = useChange();
  return (
    <>
      <Input label="Search users" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
      {change.isError && <Alert>{errorMessage(change.error)}</Alert>}
      <Loaded query={useAdmin<PlatformUser[]>(`users?search=${encodeURIComponent(q)}`)}>
        {(rows) => (
          <ul className={list}>
            {rows.map((u) => (
              <li key={u.id} className={row}>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{u.fullName}{u.isPlatformAdmin && <span className="ml-2 text-xs text-muted">Platform admin</span>}</p>
                  <p className="truncate text-xs text-muted">{u.email} · {u.status.toLowerCase()}{!u.verified && ", email not confirmed"} · {u.organizations} workspaces</p>
                </div>
                {!u.isPlatformAdmin && u.status !== "DELETED" && (
                  <Button variant="secondary" size="sm" aria-label={`${u.status === "SUSPENDED" ? "Reactivate" : "Suspend"} ${u.email}`} onClick={() => {
                    const status = u.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
                    if (confirm(`${status === "SUSPENDED" ? "Suspend" : "Reactivate"} ${u.email}?`)) change.mutate({ path: `users/${u.id}/status`, body: { status } });
                  }}>{u.status === "SUSPENDED" ? "Reactivate" : "Suspend"}</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

function Plans() {
  return <Loaded query={useAdmin<AdminPlan[]>("plans")}>{(rows) => rows.map((p) => <PlanEditor key={p.key} plan={p} />)}</Loaded>;
}

function Invoices() {
  return (
    <Loaded query={useAdmin<(InvoiceResponse & { organization: string })[]>("invoices")}>
      {(rows) => rows.length === 0 ? <p className="text-[14px] text-muted">No invoices yet.</p> : (
        <ul className={list}>
          {rows.map((i) => <li key={i.id} className={row}><span className="flex-1">{i.organization} · {i.number}</span><span>{money(i.amountDueCents, i.currency)} · {i.status.toLowerCase()}</span></li>)}
        </ul>
      )}
    </Loaded>
  );
}

function Support() {
  const change = useChange();
  return (
    <Loaded query={useAdmin<TicketResponse[]>("support")}>
      {(rows) => rows.length === 0 ? <p className="text-[14px] text-muted">No support requests.</p> : (
        <ul className={list}>
          {rows.map((t) => (
            <li key={t.id} className={row} aria-label={t.subject}>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t.subject}</p>
                <p className="whitespace-pre-wrap">{t.body}</p>
                <p className="text-xs text-muted">{t.organization} · {t.requester} · {day(t.createdAt)}</p>
              </div>
              <Select label="Status" value={t.status} onChange={(e) => change.mutate({ path: `support/${t.id}`, body: { status: e.target.value } })}>
                {TICKET_STATUSES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
              </Select>
            </li>
          ))}
        </ul>
      )}
    </Loaded>
  );
}

function System() {
  const change = useChange();
  return (
    <Loaded query={useAdmin<PlatformSystem>("system")}>
      {(s) => (
        <>
          <ul className={list}>
            {([
              ["Database", s.database ? "Up" : "Down"], ["Redis", s.redis.replace("_", " ")], ["Email delivery", s.email ? "Configured" : "Not configured"],
              ["Video server", s.meetings ? "Configured" : "Not configured"], ["Payments", s.payments ? "Configured" : "Not configured"],
            ] as const).map(([k, v]) => <li key={k} className={row}><span className="flex-1">{k}</span><span className="text-muted">{v}</span></li>)}
          </ul>
          <label className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={s.registrationOpen} onChange={(e) => change.mutate({ path: "settings", body: { registrationOpen: e.target.checked } })} />
            Anyone can sign up (invited people always can)
          </label>
          <h2 className="text-[15px] font-semibold">Recent platform and billing activity</h2>
          <ul className={list}>
            {s.audit.map((a) => <li key={a.id} className={row}><span className="flex-1">{a.action}{a.target && <span className="text-xs text-muted"> · {a.target}</span>}</span><span className="text-xs text-muted">{a.actor ?? "system"} · {new Date(a.createdAt).toLocaleString()}</span></li>)}
          </ul>
        </>
      )}
    </Loaded>
  );
}

const PANELS = { overview: Overview, organizations: Organizations, users: Users, plans: Plans, invoices: Invoices, support: Support, system: System };

export default function Admin() {
  const me = useMe();
  const [tab, setTab] = useState<(typeof TABS)[number]>("overview");
  if (me.isPending) return <Loading />;
  if (!me.data?.user.isPlatformAdmin) {
    return <main className="mx-auto max-w-md p-8"><h1 className="text-lg font-semibold">Page not found</h1><Link href="/login" className="text-secondary">Back to PerSend</Link></main>;
  }
  const Panel = PANELS[tab];
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Platform administration</h1>
        <Link href={me.data.organizations[0] ? `/w/${me.data.organizations[0].slug}` : "/onboarding"} className="text-[13px] text-secondary">Back to workspace</Link>
      </header>
      <div role="tablist" aria-label="Platform sections" className="flex flex-wrap gap-1">
        {TABS.map((t) => <Button key={t} role="tab" aria-selected={tab === t} size="sm" className="capitalize" variant={tab === t ? "primary" : "secondary"} onClick={() => setTab(t)}>{t}</Button>)}
      </div>
      <Panel />
    </main>
  );
}
