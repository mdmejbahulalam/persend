import { Prose } from "../../../components/marketing";

export const metadata = { title: "Privacy Policy — PerSend" };

export default function Page() {
  return (
    <Prose title="Privacy Policy">
      <p><strong>Draft. This policy has not had legal review and will be replaced before PerSend opens to the public.</strong></p>
      <h2>What we store</h2>
      <ul>
        <li>Account details you provide: name, email, password (as a one-way hash) and optional profile fields.</li>
        <li>Your organization&apos;s settings, members and content.</li>
        <li>Security records: sign-in attempts, sessions, IP address and browser type, and administrative actions.</li>
      </ul>
      <h2>Cookies</h2>
      <p>We set only the cookies needed to keep you signed in and to protect your requests. No advertising or tracking cookies.</p>
      <h2>Who can see it</h2>
      <p>People in your organization see your profile according to their role. Other organizations cannot.</p>
      <h2>Your choices</h2>
      <p>You can edit your profile and sign out any device. Organization owners can delete their workspace.</p>
    </Prose>
  );
}
