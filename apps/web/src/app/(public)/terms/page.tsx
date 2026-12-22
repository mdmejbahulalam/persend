import { Prose } from "../../../components/marketing";

export const metadata = { title: "Terms of Service — PerSend" };

export default function Page() {
  return (
    <Prose title="Terms of Service">
      <p><strong>Draft. These terms have not had legal review and will be replaced before PerSend opens to the public.</strong></p>
      <h2>Accounts</h2>
      <p>You are responsible for activity under your account and for keeping your password private.</p>
      <h2>Your content</h2>
      <p>Organizations and their members keep ownership of what they put into PerSend. We process it only to provide the service.</p>
      <h2>Acceptable use</h2>
      <p>Don&apos;t use the service to break the law, harass people, distribute malware or attempt to reach other organizations&apos; data.</p>
      <h2>Availability and changes</h2>
      <p>The service is under active development, is provided without warranty, and features may change.</p>
    </Prose>
  );
}
