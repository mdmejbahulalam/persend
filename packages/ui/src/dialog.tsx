"use client";
import { X } from "lucide-react";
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
        <div className="relative flex flex-col gap-4">
          <h2 className="pr-9 text-[15px] font-semibold">{title}</h2>
          {children}
          {/* Last in the DOM so that opening the dialog focuses its first field, not this. */}
          <button type="button" aria-label="Close" onClick={onClose} className="absolute -right-1.5 -top-1.5 rounded-md p-1.5 text-muted hover:bg-border/50 hover:text-text">
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
    </dialog>
  );
}
