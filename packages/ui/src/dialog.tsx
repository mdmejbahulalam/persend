"use client";
import { type ReactNode, useEffect, useRef } from "react";

/** The native dialog traps focus, closes on Escape and restores focus for us. */
export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) dialog?.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-5 text-text shadow-xl backdrop:bg-black/40">
      {open && (
        <div className="flex flex-col gap-4">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {children}
        </div>
      )}
    </dialog>
  );
}
