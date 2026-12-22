import { WebhooksService } from "../integrations/webhooks.service.js";
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { inviteInput, tokenInput, type InvitationResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, Public, RateLimit, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { AuthService, digest, newToken } from "../identity/auth.service.js";
import type { Mailer } from "../providers/mail.js";
import { DATABASE, MAILER } from "../tokens.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { OrganizationsService } from "./organizations.service.js";

const INVITE_DAYS = 7;

import { Entitlements } from "../billing/entitlements.js";

@ApiTags("invitations")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/invitations")
export class InvitationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MAILER) private readonly mail: Mailer,
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  @Get() @RequirePermission("member.invite")
  async list(@Member() member: Membership): Promise<InvitationResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) =>
      tx.organizationInvitation.findMany({
        where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, include: { role: true }, orderBy: { id: "desc" },
      }));
    return rows.map((i) => ({ id: i.id, email: i.email, role: i.role.name, expiresAt: i.expiresAt.toISOString(), createdAt: i.createdAt.toISOString() }));
  }

  /** The links are returned once, for sharing by hand; only their hashes are stored. */
  @Post() @RequirePermission("member.invite") @RateLimit(30, 3600)
  async invite(@Member() member: Membership, @Auth() auth: AuthContext, @Body(new Zod(inviteInput)) body: z.output<typeof inviteInput>) {
    const organizationId = member.organizationId;
    const result = await this.db.withTenant(organizationId, async (tx) => {
      const [role] = await this.organizations.loadGrantableRoles(tx, member, [body.roleId]);
      const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      await this.organizations.lock(tx, organizationId);
      const invited: { email: string; token: string }[] = [];
      const skipped: string[] = [];
      for (const address of new Set(body.emails)) {
        const existing = await tx.organizationMember.findFirst({ where: { status: { not: "REMOVED" }, user: { email: address } } });
        if (existing) { skipped.push(address); continue; }
        const token = newToken();
        await tx.organizationInvitation.updateMany({ where: { email: address, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.organizationInvitation.create({
          data: { organizationId, email: address, roleId: role!.id, invitedById: member.memberId, tokenHash: digest(token),
            expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) },
        });
        invited.push({ email: address, token });
      }
      // Counted after writing, so re-inviting someone does not count them twice.
      await this.entitlements.assertMembers(tx, 0, { countInvitations: true });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "member.invited", metadata: { count: invited.length, role: role!.key } });
      return { organization: organization.name, invited, skipped };
    });

    // Sent after commit, so a link never points at a rolled-back invitation.
    const invited = result.invited.map(({ email, token }) => {
      const link = this.authService.link(`/invite/${token}`);
      this.mail.send({ to: email, subject: `Join ${result.organization} on PerSend`,
        text: `You've been invited to ${result.organization}. The invitation is valid for ${INVITE_DAYS} days:\n${link}` });
      return { email, link };
    });
    return { invited, skipped: result.skipped };
  }

  @Delete(":invitationId") @HttpCode(204) @RequirePermission("member.invite")
  async revoke(@Member() member: Membership, @Param("invitationId", ParseUUIDPipe) id: string) {
    const result = await this.db.withTenant(member.organizationId, (tx) =>
      tx.organizationInvitation.updateMany({ where: { id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } }));
    if (!result.count) fail(404, "NOT_FOUND", "Invitation not found");
  }
}

/** The recipient's side. The token travels in the body to stay out of access logs. */
@ApiTags("invitations")
@Controller()
export class InvitationAcceptController {
  constructor(
    @Inject(WebhooksService) private readonly webhooks: WebhooksService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  private async find(token: string) {
    const invitation = await this.db.platform.organizationInvitation.findUnique({
      where: { tokenHash: digest(token) }, include: { organization: true, role: true },
    });
    if (!invitation || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt < new Date() || invitation.organization.status !== "ACTIVE") {
      fail(404, "INVITATION_INVALID", "This invitation has expired or was withdrawn");
    }
    return invitation;
  }

  @Post("invitations/lookup") @HttpCode(200) @Public() @RateLimit(30, 900)
  async lookup(@Body(new Zod(tokenInput)) body: z.output<typeof tokenInput>) {
    const i = await this.find(body.token);
    return { organization: i.organization.name, email: i.email, role: i.role.name };
  }

  @Post("invitations/accept") @HttpCode(200) @RateLimit(30, 900)
  async accept(@Auth() auth: AuthContext, @Body(new Zod(tokenInput)) body: z.output<typeof tokenInput>) {
    return this.announce(auth.userId, await this.organizations.acceptInvitation(auth, await this.find(body.token)));
  }

  @Get("me/invitations")
  async mine(@Auth() auth: AuthContext) {
    if (!auth.emailVerified) return [];
    const rows = await this.organizations.pendingInvitations(auth.email);
    return rows.map((i) => ({ id: i.id, organization: i.organization.name, role: i.role.name }));
  }

  @Post("me/invitations/:invitationId/accept") @HttpCode(200)
  async acceptMine(@Auth() auth: AuthContext, @Param("invitationId", ParseUUIDPipe) id: string) {
    const invitation = (await this.organizations.pendingInvitations(auth.email)).find((i) => i.id === id);
    if (!invitation) fail(404, "INVITATION_INVALID", "This invitation has expired or was withdrawn");
    return this.announce(auth.userId, await this.organizations.acceptInvitation(auth, invitation));
  }

  /** Tells people already in #general that someone arrived. */
  private async announce(userId: string, result: Awaited<ReturnType<OrganizationsService["acceptInvitation"]>>) {
    const member = await this.db.platform.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: result.organizationId, userId } } });
    if (member) await this.webhooks.emit(result.organizationId, "member.joined", member.id);
    return this.joined(result);
  }

  private joined({ conversationId, ...result }: Awaited<ReturnType<OrganizationsService["acceptInvitation"]>>) {
    if (conversationId) this.realtime.toConversation(result.organizationId, conversationId, "conversation:changed", { conversationId });
    return result;
  }
}
