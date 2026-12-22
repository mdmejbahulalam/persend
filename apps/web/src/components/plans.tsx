"use client";
import type { PublicPlan } from "@persend/shared";
import { useEffect, useState } from "react";
import { PLANS } from "../lib/features";
import { includes, price } from "../lib/money";

/** The plans as the operator has set them. Names and descriptions show even if they can't be loaded. */
export function Plans() {
  const [live, setLive] = useState<PublicPlan[]>([]);
  useEffect(() => {
    void fetch("/api/v1/plans").then((r) => (r.ok ? r.json() : [])).then(setLive, () => {});
  }, []);
  const plans = live.length ? live : PLANS.map((p) => ({ key: p.name.toLowerCase(), name: p.name, priceMonthlyCents: null, priceYearlyCents: null }) as PublicPlan);
  const priced = live.some((p) => price(p));
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <li key={p.key} className="rounded-xl border border-border bg-surface p-5">
            <h3 className="text-[15px] font-semibold">{p.name}</h3>
            <p className="mt-1.5 text-[14px] text-muted">{PLANS.find((x) => x.name.toLowerCase() === p.key)?.body}</p>
            {price(p) && <p className="mt-2 text-[15px] font-semibold">{price(p)}</p>}
            {/* Limits are only worth listing once the operator has set prices. */}
            {priced && <ul className="mt-2 text-[13px] text-muted">{includes(p.limits, p.features.meetings).map((line) => <li key={line}>{line}</li>)}</ul>}
          </li>
        ))}
      </ul>
      {!priced && <p className="mt-4 text-[13px] text-muted">Prices and limits will be announced before paid plans open. Nothing is charged today.</p>}
    </>
  );
}
