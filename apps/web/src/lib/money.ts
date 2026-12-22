import type { PlanLimits, PublicPlan } from "@persend/shared";

export const money = (cents: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);

export const bytes = (n: number) => (n < 1024 ** 2 ? `${Math.ceil(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`);

export const price = (p: PublicPlan) => {
  const parts = [
    p.priceMonthlyCents !== null && `${money(p.priceMonthlyCents, p.currency)} a month`,
    p.priceYearlyCents !== null && `${money(p.priceYearlyCents, p.currency)} a year`,
  ].filter(Boolean);
  return parts.length ? parts.join(" or ") : null;
};

/** What a plan includes, in words. */
export const includes = (limits: PlanLimits, meetings: boolean) => [
  limits.members === null ? "Unlimited people" : `Up to ${limits.members} people`,
  limits.storageGb === null ? "Unlimited file storage" : `${limits.storageGb} GB of files`,
  limits.projects === null ? "Unlimited projects" : `Up to ${limits.projects} projects`,
  meetings ? "Meetings included" : "No meetings",
];
