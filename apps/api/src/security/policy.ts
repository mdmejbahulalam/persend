// What an organization demands of a sign-in before letting it in. Used by HTTP and live connections alike.
export interface SecuritySettings {
  requireTwoFactor?: boolean;
  requireSso?: boolean;
  sso?: { issuer: string; clientId: string; secret: string; autoJoin: boolean };
}
export interface SignIn { twoFactor: boolean; ssoOrganizationId: string | null }

export const securityOf = (value: unknown) => (value ?? {}) as SecuritySettings;

export function policyBlock(organizationId: string, value: unknown, signIn: SignIn, roles: string[]) {
  const settings = securityOf(value);
  const viaSso = signIn.ssoOrganizationId === organizationId;
  // Owners keep password access, so a broken identity provider cannot lock everyone out.
  if (settings.requireSso && !viaSso && !roles.includes("owner")) {
    return { code: "SSO_REQUIRED", message: "This organization requires you to sign in with single sign-on." };
  }
  if (settings.requireTwoFactor && !signIn.twoFactor && !viaSso) {
    return { code: "TWO_FACTOR_REQUIRED_BY_ORGANIZATION", message: "This organization requires two-factor sign-in. Set it up to continue." };
  }
  return null;
}
