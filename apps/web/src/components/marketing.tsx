import Link from "next/link";
import type { ReactNode } from "react";
export { Plans } from "./plans";
import { FEATURES } from "../lib/features";

export const primaryLink = "rounded-md bg-primary px-4 py-2.5 text-[14px] font-medium text-on-primary hover:bg-primary/90";
export const secondaryLink = "rounded-md border border-border bg-surface px-4 py-2.5 text-[14px] font-medium hover:bg-sidebar";

export function Section({ id, title, lead, heading: Heading = "h2", children }: { id?: string; title: string; lead?: string; heading?: "h1" | "h2"; children?: ReactNode }) {
  return (
    <section id={id} className="mx-auto w-full max-w-5xl scroll-mt-16 px-5 py-12">
      <Heading className="text-2xl font-semibold tracking-tight">{title}</Heading>
      {lead && <p className="mt-2 max-w-2xl text-[15px] text-muted">{lead}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function FeatureGrid({ only }: { only?: string[] }) {
  return (
    <ul className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2">
      {FEATURES.filter((f) => !only || only.includes(f.title)).map((f) => (
        <li key={f.title} className="bg-surface p-5">
          <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
            {f.title}
            {!f.available && <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted">In development</span>}
          </h3>
          <p className="mt-1.5 text-[14px] text-muted">{f.body}</p>
        </li>
      ))}
    </ul>
  );
}

export function Prose({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-2xl px-5 py-12 text-[15px] leading-relaxed [&_h2]:mt-6 [&_h2]:text-[17px] [&_h2]:font-semibold [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </article>
  );
}

export const FooterLink = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="hover:text-text">{children}</Link>;
