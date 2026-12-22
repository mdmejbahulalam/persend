// Development demonstration data. Refuses to run in production. Run with: npm run seed:demo
import "reflect-metadata";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { hash } from "@node-rs/argon2";
import { createDatabase } from "@persend/database";
import { parseServerEnv } from "@persend/shared";
import { config } from "dotenv";
import { Entitlements } from "./billing/entitlements.js";
import { OrganizationsService } from "./organizations/organizations.service.js";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const env = parseServerEnv(process.env);
if (env.NODE_ENV === "production") throw new Error("Demo data must never be loaded in production");

const db = createDatabase(env.DATABASE_URL);
const organizations = new OrganizationsService(db, new Entitlements());
const password = process.env.DEMO_PASSWORD || randomBytes(9).toString("base64url");
const passwordHash = await hash(password);

const SLUG = "persend-demo";
if (await db.platform.organization.findUnique({ where: { slug: SLUG } })) {
  console.log(`The demo workspace "${SLUG}" already exists. Nothing changed.`);
} else {
  const people: [string, string, string, string, string, string | null][] = [
    // name, mailbox, title, department, role, status
    ["Amara Okafor", "amara", "Chief Executive", "Management", "owner", "AVAILABLE"],
    ["Liam Chen", "liam", "Engineering Lead", "Engineering", "team_lead", "BUSY"],
    ["Sofia Rossi", "sofia", "Marketing Manager", "Marketing", "department_manager", "DND"],
    ["Noah Haddad", "noah", "Account Executive", "Sales", "employee", "AWAY"],
    ["Priya Nair", "priya", "People Partner", "Human Resources", "hr_manager", "AVAILABLE"],
    ["Diego Alvarez", "diego", "Financial Controller", "Finance", "employee", null],
    ["Mei Tanaka", "mei", "Product Designer", "Engineering", "employee", "AVAILABLE"],
    ["Owen Brooks", "owen", "Backend Engineer", "Engineering", "employee", null],
  ];
  const users: { id: string }[] = [];
  for (const [fullName, mailbox, , , , status] of people) {
    const email = `${mailbox}@demo.persend.test`;
    const user = await db.platform.user.upsert({
      where: { email }, update: { passwordHash },
      create: { email, passwordHash, emailVerifiedAt: new Date(), profile: { create: { fullName, timeZone: "UTC" } } },
    });
    if (status) {
      const data = { status: status as "AVAILABLE" | "BUSY" | "DND" | "AWAY" };
      await db.platform.userStatusState.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    }
    users.push(user);
  }

  await organizations.syncPermissions();
  const organization = await organizations.create(users[0]!.id, {
    name: "PerSend Demo Company", slug: SLUG, description: "A demonstration workspace with sample people and departments.", sizeRange: "1-10",
  });
  const organizationId = organization.id;

  await db.withTenant(organizationId, async (tx) => {
    const departments = new Map<string, string>();
    for (const name of ["Management", "Engineering", "Marketing", "Sales", "Human Resources", "Finance"]) {
      departments.set(name, (await tx.department.create({ data: { organizationId, name } })).id);
    }
    const roles = new Map((await tx.role.findMany()).map((r) => [r.key, r.id]));
    for (const [index, [, , jobTitle, department, role]] of people.entries()) {
      const userId = users[index]!.id;
      const member = index === 0
        ? await tx.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } }, data: { jobTitle } })
        : await tx.organizationMember.create({ data: { organizationId, userId, jobTitle, workLocation: "Head office" } });
      if (index > 0) await tx.memberRole.create({ data: { organizationId, memberId: member.id, roleId: roles.get(role)! } });
      await tx.departmentMember.create({ data: { organizationId, memberId: member.id, departmentId: departments.get(department)! } });
    }
  });
  console.log(`Demo workspace created.\nSign in as amara@demo.persend.test\nPassword: ${password}`);
}
await seedChannels();
await seedWorkplace();
await seedProject();
await seedMeeting();
await db.disconnect();

/** Sample channels and messages, added once. */
async function seedChannels() {
  const organization = await db.platform.organization.findUniqueOrThrow({ where: { slug: SLUG } });
  const organizationId = organization.id;
  await db.withTenant(organizationId, async (tx) => {
    if ((await tx.channel.count()) > 1) return;
    const members = await tx.organizationMember.findMany({
      select: { id: true, user: { select: { profile: { select: { fullName: true } } } } }, orderBy: { id: "asc" },
    });
    const who = (name: string) => members.find((m) => m.user.profile?.fullName.startsWith(name))!;
    const owner = who("Amara");
    const channels: [string, "PUBLIC" | "ANNOUNCEMENT", string, string[] | "all"][] = [
      ["announcements", "ANNOUNCEMENT", "Company news", "all"],
      ["engineering", "PUBLIC", "Building the product", ["Amara", "Liam", "Mei", "Owen"]],
      ["marketing", "PUBLIC", "Campaigns and content", ["Amara", "Sofia", "Noah"]],
      ["sales", "PUBLIC", "Pipeline and customers", ["Amara", "Noah", "Sofia"]],
      ["random", "PUBLIC", "Everything else", "all"],
      ["product-updates", "PUBLIC", "What shipped", "all"],
    ];
    const ids = new Map<string, string>();
    for (const [name, type, description, people] of channels) {
      const conversation = await tx.conversation.create({ data: { organizationId, type: "CHANNEL", createdById: owner.id } });
      await tx.channel.create({ data: { organizationId, conversationId: conversation.id, type, name, description } });
      const inside = people === "all" ? members : people.map(who);
      await tx.conversationMember.createMany({
        data: inside.map((m) => ({ organizationId, conversationId: conversation.id, memberId: m.id, role: m.id === owner.id ? "MANAGER" as const : "MEMBER" as const })),
      });
      ids.set(name, conversation.id);
    }
    const lines: [string, string, string][] = [
      ["engineering", "Liam", "Morning all. The release branch is cut, so only fixes go in from here."],
      ["engineering", "Mei", "New empty states are ready for review. I kept them calm: one line and one action."],
      ["engineering", "Owen", "I'll take the review after stand-up."],
      ["engineering", "Liam", "Great. Demo is on Thursday, let's have it merged by Wednesday."],
      ["engineering", "Amara", "Looking forward to it. Shout if anything is blocking you."],
      ["announcements", "Amara", "Welcome to PerSend, everyone."],
      ["random", "Noah", "Coffee machine on the second floor is working again."],
    ];
    const seq = new Map<string, number>();
    const start = Date.now() - lines.length * 4 * 60_000;
    for (const [index, [channel, name, text]] of lines.entries()) {
      const conversationId = ids.get(channel)!;
      const next = (seq.get(conversationId) ?? 0) + 1;
      seq.set(conversationId, next);
      const createdAt = new Date(start + index * 4 * 60_000);
      const message = await tx.message.create({
        data: {
          organizationId, conversationId, seq: next, senderId: who(name).id, clientMessageId: randomUUID(), createdAt,
          content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }, plainText: text,
        },
      });
      if (name === "Mei") {
        await tx.messageReaction.createMany({
          data: ["Liam", "Amara"].map((n) => ({ organizationId, messageId: message.id, memberId: who(n).id, emoji: "🎉" })),
        });
      }
      await tx.conversation.update({ where: { id: conversationId }, data: { lastSeq: next, lastMessageAt: createdAt } });
    }
    // Sample history counts as already read.
    for (const [conversationId, last] of seq) await tx.conversationMember.updateMany({ where: { conversationId }, data: { lastReadSeq: last } });
    console.log("Added sample channels and messages.");
  });
}

/** Sample teams and announcements, added once. */
async function seedWorkplace() {
  const { id: organizationId } = await db.platform.organization.findUniqueOrThrow({ where: { slug: SLUG } });
  await db.withTenant(organizationId, async (tx) => {
    if ((await tx.announcement.count()) > 0 || (await tx.team.count()) > 0) return;
    const members = await tx.organizationMember.findMany({ select: { id: true, user: { select: { profile: { select: { fullName: true } } } } } });
    const who = (name: string) => members.find((m) => m.user.profile?.fullName.startsWith(name))!.id;
    for (const [name, description, lead, others] of [
      ["Platform", "Services and infrastructure", "Liam", ["Mei", "Owen"]],
      ["Campaigns", "Launches and content", "Sofia", ["Noah"]],
    ] as const) {
      const team = await tx.team.create({ data: { organizationId, name, description, leadId: who(lead) } });
      await tx.teamMember.createMany({ data: [lead, ...others].map((n) => ({ organizationId, teamId: team.id, memberId: who(n) })) });
    }
    const body = "The office is closed on 25 and 26 December. Please acknowledge so we know you have seen this.";
    const announcement = await tx.announcement.create({
      data: {
        organizationId, authorId: who("Amara"), title: "Holiday closure", plainText: body, status: "PUBLISHED", publishedAt: new Date(),
        pinned: true, requiresAck: true, content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: body }] }] },
      },
    });
    await tx.announcementTarget.create({ data: { organizationId, announcementId: announcement.id, type: "ORGANIZATION" } });
    console.log("Added sample teams and an announcement.");
  });
}

/** A sample project with tasks, added once. */
async function seedProject() {
  const { id: organizationId } = await db.platform.organization.findUniqueOrThrow({ where: { slug: SLUG } });
  await db.withTenant(organizationId, async (tx) => {
    if ((await tx.project.count()) > 0) return;
    const members = await tx.organizationMember.findMany({ select: { id: true, user: { select: { profile: { select: { fullName: true } } } } } });
    const who = (name: string) => members.find((m) => m.user.profile?.fullName.startsWith(name))!.id;
    const inDays = (n: number) => new Date(new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10));
    const project = await tx.project.create({
      data: { organizationId, createdById: who("Amara"), name: "Product launch", description: "Everything for the next release.", priority: "HIGH", dueDate: inDays(21) },
    });
    await tx.projectMember.createMany({
      data: ["Amara", "Liam", "Mei", "Owen", "Sofia"].map((n) => ({ organizationId, projectId: project.id, memberId: who(n), isManager: n === "Amara" || n === "Liam" })),
    });
    const tasks = [
      ["Finalise empty states", "IN_REVIEW", "MEDIUM", "Mei", 1], ["Review release branch", "IN_PROGRESS", "HIGH", "Owen", 2],
      ["Prepare the demo", "TODO", "HIGH", "Liam", 4], ["Write the announcement", "TODO", "MEDIUM", "Sofia", 9],
      ["Cut the release branch", "COMPLETED", "MEDIUM", "Liam", -1],
    ] as const;
    for (const [index, [title, status, priority, name, days]] of tasks.entries()) {
      const task = await tx.task.create({
        data: {
          organizationId, projectId: project.id, creatorId: who("Amara"), title, status, priority, dueDate: inDays(days),
          position: String(index + 1).padStart(8, "0"), completedAt: status === "COMPLETED" ? new Date() : null,
        },
      });
      await tx.taskAssignee.create({ data: { organizationId, taskId: task.id, memberId: who(name) } });
    }
    console.log("Added a sample project.");
  });
}

/** One upcoming meeting, added once. */
async function seedMeeting() {
  const { id: organizationId } = await db.platform.organization.findUniqueOrThrow({ where: { slug: SLUG } });
  await db.withTenant(organizationId, async (tx) => {
    if ((await tx.meeting.count()) > 0) return;
    const members = await tx.organizationMember.findMany({ select: { id: true, user: { select: { profile: { select: { fullName: true } } } } } });
    const who = (name: string) => members.find((m) => m.user.profile?.fullName.startsWith(name))!.id;
    const start = new Date(Date.now() + 2 * 86_400_000);
    start.setHours(10, 0, 0, 0);
    const meeting = await tx.meeting.create({
      data: { organizationId, hostId: who("Amara"), title: "Launch review", scheduledStart: start, scheduledEnd: new Date(start.getTime() + 1_800_000) },
    });
    await tx.meetingParticipant.createMany({ data: ["Amara", "Liam", "Mei", "Owen", "Sofia"].map((n) => ({ organizationId, meetingId: meeting.id, memberId: who(n) })) });
    console.log("Added a sample meeting.");
  });
}
