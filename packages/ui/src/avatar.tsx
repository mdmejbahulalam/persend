"use client";
import { useState } from "react";
import { cn } from "./cn";

export type Presence = "available" | "busy" | "dnd" | "away" | "offline";

const PRESENCE: Record<Presence, { label: string; dot: string }> = {
  available: { label: "Available", dot: "bg-success" },
  busy: { label: "Busy", dot: "bg-danger" },
  dnd: { label: "Do not disturb", dot: "bg-danger after:absolute after:inset-x-0.5 after:top-1/2 after:h-0.5 after:-translate-y-1/2 after:bg-surface" },
  away: { label: "Away", dot: "bg-warning" },
  offline: { label: "Offline", dot: "bg-muted" },
};

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

export function Avatar({ name, presence, src, className }: { name: string; presence?: Presence; src?: string; className?: string }) {
  const state = presence && PRESENCE[presence];
  // A picture that cannot be loaded falls back to initials.
  const [failed, setFailed] = useState<string>();
  return (
    <span
      role="img"
      aria-label={state ? `${name}, ${state.label}` : name}
      title={state ? `${name} · ${state.label}` : name}
      className={cn("relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-[13px] font-semibold", className)}
    >
      {src && failed !== src ? <img src={src} alt="" onError={() => setFailed(src)} className="size-full rounded-[inherit] object-cover" /> : initials(name)}
      {state && <span className={cn("absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-surface", state.dot)} />}
    </span>
  );
}
