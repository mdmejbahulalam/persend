export const PERMISSIONS = {
  "organization.update": "Change organization settings",
  "organization.delete": "Delete the organization",
  "organization.export": "Export organization data",
  "billing.manage": "Manage subscription and billing",
  "security.manage": "Change security policies",
  "member.view": "View the employee directory",
  "member.invite": "Invite people",
  "member.update": "Edit members",
  "member.remove": "Suspend or remove members",
  "role.manage": "Create roles and assign permissions",
  "department.manage": "Create and manage departments",
  "team.manage": "Create and manage teams",
  "channel.create": "Create channels",
  "channel.manage": "Edit, archive and delete any channel",
  "channel.join": "Browse and join public channels",
  "message.send": "Send messages",
  "message.moderate": "Delete others' messages",
  "file.upload": "Upload files",
  "file.manage": "Delete any file",
  "announcement.publish": "Publish announcements",
  "project.create": "Create projects",
  "project.manage": "Manage any project",
  "meeting.create": "Start and schedule meetings",
  "analytics.view": "View organization analytics",
  "integration.manage": "Manage integrations, API keys and webhooks",
  "audit.view": "View audit logs",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export interface SystemRole {
  key: string;
  name: string;
  permissions: readonly Permission[];
}

const employee: Permission[] = [
  "member.view", "channel.create", "channel.join", "message.send",
  "file.upload", "project.create", "meeting.create",
];
const teamLead: Permission[] = [...employee, "team.manage"];
const departmentManager: Permission[] = [...teamLead, "announcement.publish", "analytics.view"];
const hrManager: Permission[] = [
  ...employee, "member.invite", "member.update", "member.remove",
  "department.manage", "announcement.publish",
];
const admin = ALL_PERMISSIONS.filter((p) => p !== "organization.delete" && p !== "billing.manage");

/** Created for every new organization. Guests only act in channels they are added to. */
export const SYSTEM_ROLES: readonly SystemRole[] = [
  { key: "owner", name: "Organization Owner", permissions: ALL_PERMISSIONS },
  { key: "admin", name: "Organization Admin", permissions: admin },
  { key: "hr_manager", name: "HR/Admin Manager", permissions: hrManager },
  { key: "department_manager", name: "Department Manager", permissions: departmentManager },
  { key: "team_lead", name: "Team Lead", permissions: teamLead },
  { key: "employee", name: "Employee", permissions: employee },
  { key: "guest", name: "Guest", permissions: ["message.send", "file.upload"] },
];

/** Nobody may grant a permission they do not hold themselves. */
export function canGrant(actor: ReadonlySet<Permission>, requested: readonly Permission[]): boolean {
  return requested.every((p) => actor.has(p));
}
