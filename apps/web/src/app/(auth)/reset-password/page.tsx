import { Suspense } from "react";
import { TokenForm } from "../../../components/token-form";

export default function Page() {
  return (
    <Suspense>
      <TokenForm title="Choose a new password" subtitle="At least 10 characters. You'll be signed out everywhere."
        endpoint="/auth/reset-password" field="New password" autoComplete="new-password" action="Set password" done="Password changed" />
    </Suspense>
  );
}
