"use client";
import { useQueryClient } from "@tanstack/react-query";
import type { TwoFactorSetup } from "@persend/shared";
import { Alert, Button, Input } from "@persend/ui";
import QRCode from "qrcode";
import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { useAction, useMe } from "../lib/queries";
import { Card } from "./settings-tabs";

export function TwoFactorCard() {
  const me = useMe();
  const client = useQueryClient();
  const enabled = me.data?.user.twoFactorEnabled;
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<(TwoFactorSetup & { qr: string }) | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);

  const begin = useAction(async () => {
    const next = await api<TwoFactorSetup>("/me/two-factor/setup", { method: "POST", body: { password } });
    setSetup({ ...next, qr: await QRCode.toDataURL(next.otpauthUrl, { margin: 1, width: 176 }) });
    setPassword("");
  });
  const enable = useAction(async () => {
    const { recoveryCodes } = await api<{ recoveryCodes: string[] }>("/me/two-factor/enable", { method: "POST", body: { code } });
    setRecovery(recoveryCodes);
    setSetup(null);
    setCode("");
  });
  const disable = useAction(async () => {
    await api("/me/two-factor/disable", { method: "POST", body: { password, code } });
    setPassword("");
    setCode("");
  }, [["me"]]);
  const error = begin.error ?? enable.error ?? disable.error;
  const passwordField = <Input label="Your password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />;
  const codeField = <Input label="Code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />;

  return (
    <Card title="Two-factor sign-in" description="A code from an authenticator app, as well as your password.">
      {error && <Alert>{errorMessage(error)}</Alert>}
      {recovery ? (
        <>
          <Alert tone="info">Save these recovery codes somewhere safe. Each works once if you lose your phone. They are not shown again.</Alert>
          <ul className="grid grid-cols-2 gap-1 font-mono text-[13px]" aria-label="Recovery codes">{recovery.map((r) => <li key={r}>{r}</li>)}</ul>
          <Button className="self-start" onClick={() => { setRecovery(null); void client.invalidateQueries(); }}>I have saved them</Button>
        </>
      ) : enabled ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); disable.mutate(); }}>
          <p className="text-[14px]">Two-factor sign-in is on.</p>
          {passwordField}
          {codeField}
          <Button type="submit" variant="secondary" className="self-start" disabled={disable.isPending}>Turn off</Button>
        </form>
      ) : setup ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); enable.mutate(); }}>
          <p className="text-[14px]">Scan this with your authenticator app, or enter the key by hand, then type the code it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- generated in the browser */}
          <img src={setup.qr} alt="QR code for your authenticator app" width={176} height={176} />
          <p className="break-all font-mono text-[13px]" data-testid="totp-secret">{setup.secret}</p>
          {codeField}
          <Button type="submit" className="self-start" disabled={enable.isPending}>Turn on</Button>
        </form>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); begin.mutate(); }}>
          {passwordField}
          <Button type="submit" variant="secondary" className="self-start" disabled={begin.isPending}>Set up</Button>
        </form>
      )}
    </Card>
  );
}
