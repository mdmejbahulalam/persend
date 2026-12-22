import { createDefaultChannel, joinDefaultChannel } from "../messaging/channels.js";
import { Inject, Injectable } from "@nestjs/common";
import type { Database, TenantTransaction } from "@persend/database";
import { canGrant, PERMISSIONS, SYSTEM_ROLES, type Permission } from "@persend/shared";
import { Entitlements } from "../billing/entitlements.js";
import { audit, type AuthContext, fail, type Membership } from "../common/http.js";
import { DATABASE } from "../tokens.js";

@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  /** Keeps the permission catalog in the database in step with the code. */
  async syncPermissions() {
    for (const [key, description] of Object.entries(PERMISSIONS)) {
      await this.db.platform.permission.upsert({ where: { key }, create: { key, description }, update: { description } });
    }
  }

  create(userId: string, input: { name: string; slug: string; description?: string | null; sizeRange?: string; timeZone?: string }) {
    return this.db.platform.$transaction(async (tx) => {
      if (await tx.organization.findUnique({ where: { slug: input.slug } })) fail(409, "SLUG_TAKEN", "That workspace URL is taken");
      const organization = await tx.organization.create({ data: { ...input, settings: { create: {} } } });
      const organizationId = organization.id;
      const member = await tx.organizationMember.create({ data: { organizationId, userId } });
      for (const role of SYSTEM_ROLES) {
        const created = await tx.role.create({ data: { organizationId, key: role.key, name: role.name, isSystem: true } });
        await tx.rolePermission.createMany({ data: role.permissions.map((permissionKey) => ({ organizationId, roleId: created.id, permissionKey })) });
        if (role.key === "owner") await tx.memberRole.create({ data: { organizationId, memberId: member.id, roleId: created.id } });
      }
      await createDefaultChannel(tx, organizationId, member.id);
      await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "organization.created" } });
      return organization;
    });
  }

  /** Invitations still open for this address. Callers must have verified the address. */
  pendingInvitations(email: string) {
    return this.db.platform.organizationInvitation.findMany({
      where: { email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, organization: { status: "ACTIVE" } },
      include: { organization: true, role: true },
    });
  }

  async acceptInvitation(auth: AuthContext, invitation: { id: string; email: string; organizationId: string; roleId: string; organization: { slug: string } }) {
    if (!auth.emailVerified) fail(403, "EMAIL_NOT_VERIFIED", "Confirm your email first");
    if (invitation.email.toLowerCase() !== auth.email.toLowerCase()) {
      fail(403, "WRONG_ACCOUNT", `This invitation was sent to ${invitation.email}. Sign in with that address.`);
    }
    const { organizationId, roleId } = invitation;
    const conversationId = await this.db.withTenant(organizationId, async (tx) => {
      // Claim first: a second accept of the same link finds nothing to claim.
      const claimed = await tx.organizationInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() },
      });
      if (!claimed.count) fail(404, "INVITATION_INVALID", "This invitation has expired or was withdrawn");
      const existing = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: auth.userId } } });
      // A suspension is not lifted by holding an old invitation.
      if (existing?.status === "SUSPENDED") fail(403, "SUSPENDED", "Your access to this organization is suspended");
      if (existing?.status === "ACTIVE") return;
      await this.lock(tx, organizationId);
      await this.entitlements.assertMembers(tx, 1);
      const member = existing
        ? await tx.organizationMember.update({ where: { id: existing.id }, data: { status: "ACTIVE", joinedAt: new Date() } })
        : await tx.organizationMember.create({ data: { organizationId, userId: auth.userId } });
      await tx.memberRole.deleteMany({ where: { memberId: member.id } });
      await tx.memberRole.create({ data: { organizationId, memberId: member.id, roleId } });
      const role = await tx.role.findUniqueOrThrow({ where: { id: roleId } });
      const joined = role.key === "guest" ? null : await joinDefaultChannel(tx, organizationId, member.id);
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "member.joined", targetType: "member", targetId: member.id });
      return joined;
    });
    return { organizationId, slug: invitation.organization.slug, conversationId };
  }

  /** Serializes changes that could race, such as two owners removing each other. */
  async lock(tx: TenantTransaction, organizationId: string) {
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
  }

  async memberPermissions(tx: TenantTransaction, memberId: string) {
    const rows = await tx.rolePermission.findMany({ where: { role: { memberRoles: { some: { memberId } } } } });
    return rows.map((r) => r.permissionKey as Permission);
  }

  /** You may not act on someone who can do things you cannot. */
  async loadManageable(tx: TenantTransaction, actor: Membership, memberId: string) {
    const target = await tx.organizationMember.findUnique({
      where: { id: memberId }, include: { memberRoles: { include: { role: true } } },
    });
    if (!target) fail(404, "NOT_FOUND", "Member not found");
    if (target.id !== actor.memberId && !canGrant(actor.permissions, await this.memberPermissions(tx, memberId))) {
      fail(403, "FORBIDDEN", "This person has more access than you do");
    }
    return target;
  }

  async loadGrantableRoles(tx: TenantTransaction, actor: Membership, roleIds: string[]) {
    const roles = await tx.role.findMany({ where: { id: { in: roleIds } }, include: { rolePermissions: true } });
    if (roles.length !== new Set(roleIds).size) fail(404, "NOT_FOUND", "Role not found");
    const requested = roles.flatMap((r) => r.rolePermissions.map((p) => p.permissionKey as Permission));
    if (!canGrant(actor.permissions, requested)) fail(403, "FORBIDDEN", "You can't grant access you don't have");
    return roles;
  }

  async assertAnOwnerRemains(tx: TenantTransaction) {
    const owners = await tx.organizationMember.count({ where: { status: "ACTIVE", memberRoles: { some: { role: { key: "owner" } } } } });
    if (owners === 0) fail(409, "LAST_OWNER", "An organization needs at least one owner");
  }
}
