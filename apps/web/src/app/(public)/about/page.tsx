import { Prose } from "../../../components/marketing";

export const metadata = { title: "About — PerSend" };

export default function Page() {
  return (
    <Prose title="About PerSend">
      <p>PerSend is a digital workplace for organizations: a calm, professional place for people to talk and get work done together.</p>
      <p>The name comes from a style of football built on short, quick passes and everyone staying connected. We want work to move the same way.</p>
      <h2>What we care about</h2>
      <ul>
        <li>Clear communication over noise.</li>
        <li>Privacy inside and between organizations. Analytics are never a tool for watching individuals.</li>
        <li>Saying plainly what works and what doesn&apos;t yet.</li>
      </ul>
    </Prose>
  );
}
