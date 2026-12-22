import Link from "next/link";
import type { ReactNode } from "react";
import { Logo, Mark } from "../../components/logo";
import { FooterLink, primaryLink } from "../../components/marketing";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-5 px-5">
          <Logo />
          <nav aria-label="Main" className="hidden gap-4 text-[14px] text-muted sm:flex">
            <FooterLink href="/features">Features</FooterLink>
            <FooterLink href="/pricing">Pricing</FooterLink>
            <FooterLink href="/about">About</FooterLink>
          </nav>
          <Link href="/login" className="ml-auto text-[14px] font-medium">Sign in</Link>
          <Link href="/register" className={`${primaryLink} !py-1.5`}>Start for Free</Link>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-5xl flex-wrap gap-x-5 gap-y-2 px-5 py-6 text-[13px] text-muted">
          <span className="mr-auto flex items-center gap-2"><Mark className="size-5" />© {new Date().getFullYear()} PerSend</span>
          <FooterLink href="/features">Features</FooterLink>
          <FooterLink href="/pricing">Pricing</FooterLink>
          <FooterLink href="/about">About</FooterLink>
          <FooterLink href="/contact">Contact</FooterLink>
          <FooterLink href="/terms">Terms</FooterLink>
          <FooterLink href="/privacy">Privacy</FooterLink>
        </div>
      </footer>
    </div>
  );
}
