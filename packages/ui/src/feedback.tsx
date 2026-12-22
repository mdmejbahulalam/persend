import type { ReactNode } from "react";
import { cn } from "./cn";

export function Alert({ tone = "danger", children }: { tone?: "danger" | "success" | "info"; children: ReactNode }) {
  const styles = { danger: "border-danger/40 text-danger", success: "border-success/40 text-success", info: "border-border text-muted" };
  return (
    <p role={tone === "danger" ? "alert" : "status"} className={cn("rounded-md border bg-surface px-3 py-2 text-[13px]", styles[tone])}>
      {children}
    </p>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 p-8 text-[13px] text-muted">
      <span className="size-4 animate-spin rounded-full border-2 border-border border-t-primary" />
      {label}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center">
      <p className="text-[15px] font-semibold">{title}</p>
      {children && <div className="text-[13px] text-muted">{children}</div>}
    </div>
  );
}
