import Link from "next/link";
import { Plans, primaryLink, Section } from "../../../components/marketing";

export const metadata = { title: "Pricing — PerSend" };

export default function Page() {
  return (
    <Section heading="h1" title="Pricing" lead="Four plans, from a small team to an enterprise.">
      <Plans />
      <Link href="/register" className={`${primaryLink} mt-6 inline-block`}>Start for Free</Link>
    </Section>
  );
}
