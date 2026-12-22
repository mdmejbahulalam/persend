import Image from "next/image";
import Link from "next/link";
import { FeatureGrid, Plans, primaryLink, secondaryLink, Section } from "../../components/marketing";
import { FAQ } from "../../lib/features";
import screenshot from "../../../public/workspace.jpg";

export default function Landing() {
  return (
    <>
      <div className="mx-auto max-w-5xl px-5 pt-16 pb-8 text-center">
        <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">Your team&apos;s conversations. One connected workspace.</h1>
        <p className="mx-auto mt-4 max-w-2xl text-[17px] text-muted text-pretty">
          Bring your people, conversations, projects, and everyday work together with PerSend. A smarter way for modern organizations to collaborate.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link href="/register" className={primaryLink}>Start for Free</Link>
          <Link href="#features" className={secondaryLink}>Explore Features</Link>
        </div>
      </div>
      <figure className="mx-auto max-w-5xl px-5">
        <Image src={screenshot} alt="The PerSend workspace showing a channel conversation" priority className="rounded-xl border border-border shadow-lg" />
        <figcaption className="mt-2 text-center text-xs text-muted">The workspace as it is today, with demonstration data.</figcaption>
      </figure>
      <Section id="features" title="Built around how organizations work" lead="Your structure, your people and their conversations today. Files, projects and meetings are being built on that foundation.">
        <FeatureGrid />
      </Section>
      <Section title="Control that stays with you" lead="Owners decide who can do what. Nobody can grant access they don't have themselves, and a workspace can never lose its last owner.">
        <FeatureGrid only={["Secure workspaces", "Invitations and roles"]} />
      </Section>
      <Section title="Plans"><Plans /></Section>
      <Section title="Questions">
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {FAQ.map(([q, a]) => (
            <details key={q} className="px-5 py-3">
              <summary className="cursor-pointer text-[15px] font-medium">{q}</summary>
              <p className="mt-2 text-[14px] text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Section>
      <div className="mx-auto max-w-5xl px-5 py-12 text-center">
        <h2 className="text-2xl font-semibold tracking-tight">Set up your workspace in a few minutes</h2>
        <Link href="/register" className={`${primaryLink} mt-5 inline-block`}>Start for Free</Link>
      </div>
    </>
  );
}
