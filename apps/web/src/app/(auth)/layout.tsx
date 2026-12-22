import type { ReactNode } from "react";
import { Logo } from "../../components/logo";
import { Providers } from "../../components/providers";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <Providers>
      <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-10">
        <Logo />
        {children}
      </main>
    </Providers>
  );
}
