import { Suspense } from "react";
import { TokenForm } from "../../../components/token-form";

export default function Page() {
  return (
    <Suspense>
      <TokenForm title="Confirm your email" subtitle="Enter the password you chose, so only you can activate this account."
        endpoint="/auth/verify-email" field="Password" autoComplete="current-password" action="Confirm email" done="Email confirmed" />
    </Suspense>
  );
}
