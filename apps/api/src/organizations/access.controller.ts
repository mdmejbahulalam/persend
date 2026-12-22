// Roles and departments.
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Database } from "@persend/database";
import { canGrant, departmentInput, roleInput, type DepartmentResponse, type Permission, type RoleResponse } from "@persend/shared";
import type { z } from "zod";
import { OrganizationGuard, RequirePermission } from "../common/guards.js";
import { Auth, audit, type AuthContext, fail, Member, type Membership, Zod } from "../common/http.js";
import { DATABASE } from "../tokens.js";

@ApiTags("roles")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/roles")
export class RolesController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get() @RequirePermission("member.view")
  async list(@Member() member: Membership): Promise<RoleResponse[]> {
    const roles = await this.db.withTenant(member.organizationId, (tx) =>
      tx.role.findMany({ include: { rolePermissions: true, _count: { select: { memberRoles: true } } }, orderBy: { id: "asc" } }));
    return roles.map((r) => ({
      id: r.id, key: r.key, name: r.name, description: r.description, isSystem: r.isSystem,
      permissions: r.rolePermissions.map((p) => p.permissionKey as Permission), memberCount: r._count.memberRoles,
    }));
  }

  @Post() @RequirePermission("role.manage")
  async create(@Auth() auth: AuthContext, @Member() member: Membership, @Body(new Zod(roleInput)) body: z.output<typeof roleInput>) {
    if (!canGrant(member.permissions, body.permissions)) fail(403, "FORBIDDEN", "You can't grant access you don't have");
    const organizationId = member.organizationId;
    return this.db.withTenant(organizationId, async (tx) => {
      const role = await tx.role.create({
        data: { organizationId, key: `custom_${crypto.randomUUID()}`, name: body.name, description: body.description },
      });
      await tx.rolePermission.createMany({ data: body.permissions.map((permissionKey) => ({ organizationId, roleId: role.id, permissionKey })) });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "role.created", targetType: "role", targetId: role.id });
      return { id: role.id };
    });
  }

  @Patch(":roleId") @HttpCode(204) @RequirePermission("role.manage")
  async update(@Auth() auth: AuthContext, @Member() member: Membership, @Param("roleId", ParseUUIDPipe) roleId: string,
    @Body(new Zod(roleInput)) body: z.output<typeof roleInput>) {
    const organizationId = member.organizationId;
    await this.db.withTenant(organizationId, async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId }, include: { rolePermissions: true } });
      if (!role) fail(404, "NOT_FOUND", "Role not found");
      if (role.key === "owner") fail(409, "ROLE_LOCKED", "The Owner role always has every permission");
      // Both the old and the new set must be within reach, or a lesser admin could strip a greater one.
      const touched = [...role.rolePermissions.map((p) => p.permissionKey as Permission), ...body.permissions];
      if (!canGrant(member.permissions, touched)) fail(403, "FORBIDDEN", "This role has access you don't have");
      await tx.role.update({
        where: { id: roleId },
        data: role.isSystem ? { description: body.description } : { name: body.name, description: body.description },
      });
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.rolePermission.createMany({ data: body.permissions.map((permissionKey) => ({ organizationId, roleId, permissionKey })) });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "role.updated", targetType: "role", targetId: roleId });
    });
  }

  @Delete(":roleId") @HttpCode(204) @RequirePermission("role.manage")
  async remove(@Auth() auth: AuthContext, @Member() member: Membership, @Param("roleId", ParseUUIDPipe) roleId: string) {
    const organizationId = member.organizationId;
    await this.db.withTenant(organizationId, async (tx) => {
      const role = await tx.role.findUnique({
        where: { id: roleId }, include: { rolePermissions: true, _count: { select: { memberRoles: true, organizationInvitations: true } } },
      });
      if (!role) fail(404, "NOT_FOUND", "Role not found");
      if (role.isSystem) fail(409, "ROLE_LOCKED", "Built-in roles can't be deleted");
      if (!canGrant(member.permissions, role.rolePermissions.map((p) => p.permissionKey as Permission))) {
        fail(403, "FORBIDDEN", "This role has access you don't have");
      }
      if (role._count.memberRoles > 0) fail(409, "ROLE_IN_USE", "Move its members to another role first");
      await tx.organizationInvitation.deleteMany({ where: { roleId } });
      await tx.role.delete({ where: { id: roleId } });
      await audit(tx, { organizationId, actorUserId: auth.userId, action: "role.deleted", targetType: "role", targetId: roleId });
    });
  }
}

@ApiTags("departments")
@UseGuards(OrganizationGuard)
@Controller("organizations/:organizationId/departments")
export class DepartmentsController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get() @RequirePermission("member.view")
  async list(@Member() member: Membership): Promise<DepartmentResponse[]> {
    const rows = await this.db.withTenant(member.organizationId, (tx) =>
      tx.department.findMany({ where: { deletedAt: null }, include: { _count: { select: { departmentMembers: true } } }, orderBy: { name: "asc" } }));
    return rows.map((d) => ({ id: d.id, name: d.name, description: d.description, memberCount: d._count.departmentMembers }));
  }

  @Post() @RequirePermission("department.manage")
  async create(@Member() member: Membership, @Body(new Zod(departmentInput)) body: z.output<typeof departmentInput>) {
    const organizationId = member.organizationId;
    const row = await this.db.withTenant(organizationId, (tx) => tx.department.create({ data: { organizationId, ...body } }));
    return { id: row.id };
  }

  @Patch(":departmentId") @HttpCode(204) @RequirePermission("department.manage")
  async update(@Member() member: Membership, @Param("departmentId", ParseUUIDPipe) id: string, @Body(new Zod(departmentInput)) body: z.output<typeof departmentInput>) {
    const result = await this.db.withTenant(member.organizationId, (tx) => tx.department.updateMany({ where: { id, deletedAt: null }, data: body }));
    if (!result.count) fail(404, "NOT_FOUND", "Department not found");
  }

  @Delete(":departmentId") @HttpCode(204) @RequirePermission("department.manage")
  async remove(@Member() member: Membership, @Param("departmentId", ParseUUIDPipe) id: string) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      const result = await tx.department.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
      if (!result.count) fail(404, "NOT_FOUND", "Department not found");
      await tx.departmentMember.deleteMany({ where: { departmentId: id } });
    });
  }
}
