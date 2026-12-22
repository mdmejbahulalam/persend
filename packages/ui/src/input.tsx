import { type ComponentProps, type ReactNode, useId } from "react";
import { cn } from "./cn";

const control =
  "rounded-md border border-border bg-surface px-3 text-[15px] placeholder:text-muted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60";

interface FieldProps { label: string; hint?: ReactNode; error?: string }

function Field({ id, label, hint, error, children }: FieldProps & { id: string; children: ReactNode }) {
  const help = error ?? hint;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      {children}
      {help && <p id={`${id}-help`} className={cn("text-xs", error ? "text-danger" : "text-muted")}>{help}</p>}
    </div>
  );
}

const a11y = (id: string, { hint, error }: Omit<FieldProps, "label">) => ({
  id,
  "aria-invalid": Boolean(error),
  "aria-describedby": error || hint ? `${id}-help` : undefined,
});

export function Input({ label, hint, error, className, id, ...props }: ComponentProps<"input"> & FieldProps) {
  const generated = useId();
  const key = id ?? generated;
  return (
    <Field id={key} label={label} hint={hint} error={error}>
      <input {...a11y(key, { hint, error })} className={cn(control, "h-9", error && "border-danger", className)} {...props} />
    </Field>
  );
}

export function Textarea({ label, hint, error, className, id, ...props }: ComponentProps<"textarea"> & FieldProps) {
  const generated = useId();
  const key = id ?? generated;
  return (
    <Field id={key} label={label} hint={hint} error={error}>
      <textarea {...a11y(key, { hint, error })} className={cn(control, "min-h-24 py-2", error && "border-danger", className)} {...props} />
    </Field>
  );
}

export function Select({ label, hint, error, className, id, children, ...props }: ComponentProps<"select"> & FieldProps) {
  const generated = useId();
  const key = id ?? generated;
  return (
    <Field id={key} label={label} hint={hint} error={error}>
      <select {...a11y(key, { hint, error })} className={cn(control, "h-9 px-2", className)} {...props}>{children}</select>
    </Field>
  );
}
