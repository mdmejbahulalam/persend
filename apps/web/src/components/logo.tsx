import Link from "next/link";

/** A letter P whose bowl points forward, as in "send". Brand files: public/brand. */
export function Mark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path className="fill-on-primary" fillRule="evenodd" d="M8 7h9.5L25 14l-7.5 7H13v4a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V7Zm5 4.5v5h2.7L18.4 14l-2.7-2.5H13Z" />
      <circle cx="23.5" cy="23.5" r="2.5" className="fill-accent" />
    </svg>
  );
}

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 text-[17px] font-semibold tracking-tight">
      <Mark />
      <span>Per<span className="text-primary">Send</span></span>
    </Link>
  );
}
