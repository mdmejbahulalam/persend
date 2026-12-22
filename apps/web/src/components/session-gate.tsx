"use client";
import type { MeResponse } from "@persend/shared";
import { Alert, Button, Loading } from "@persend/ui";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { ApiError, errorMessage } from "../lib/api";
import { useMe } from "../lib/queries";

/** Renders its children only for a signed-in person. The API enforces access; this handles navigation. */
export function SessionGate({ children }: { children: (me: MeResponse) => ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const path = usePathname();
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [signedOut, path, router]);

  if (me.data) return children(me.data);
  if (me.isError && !signedOut) {
    return (
      <div className="mx-auto flex max-w-sm flex-col gap-3 p-8">
        <Alert>{errorMessage(me.error)}</Alert>
        <Button onClick={() => me.refetch()}>Try again</Button>
      </div>
    );
  }
  return <Loading />;
}
