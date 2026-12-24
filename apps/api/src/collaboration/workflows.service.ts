// Automations: something happens, then a short list of actions runs. They act as the person who
// wrote them, so a workflow can never do what its author could not do by hand.
import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Database, Workflow } from "@persend/database";
import type { WorkflowStep, WorkflowTrigger } from "@persend/shared";
import { fail, type Membership } from "../common/http.js";
import { personSelect, person, MessagingService } from "../messaging/messaging.service.js";
import { PostingService, textDocument } from "../messaging/posting.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { DATABASE } from "../tokens.js";

/** The next time a weekly clock time comes round in its time zone. Checked minute by minute. */
export function nextRun(trigger: Extract<WorkflowTrigger, { type: "schedule" }>, after = new Date()) {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: trigger.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const start = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  // Eight days covers every weekday, including the one skipped by a clock change.
  for (let t = start; t < start + 8 * 86_400_000; t += 60_000) {
    const parts = Object.fromEntries(format.formatToParts(t).map((p) => [p.type, p.value]));
    if (`${parts.hour}:${parts.minute}` === trigger.time && trigger.days.includes(days.indexOf(parts.weekday!))) return new Date(t);
  }
  return null;
}

/** Replaces {{person}} and {{field:Name}} in a step's text. Unknown names stay as written. */
export const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{\{\s*(?:field:)?([^}]+?)\s*\}\}/g, (whole, key: string) => values[key] ?? whole);

@Injectable()
export class WorkflowsService {
  private readonly logger = new Logger("Workflows");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(PostingService) private readonly posting: PostingService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  /** Throws unless this person may do everything the workflow describes. */
  async check(member: Membership, trigger: WorkflowTrigger, steps: WorkflowStep[]) {
    await this.db.withTenant(member.organizationId, async (tx) => {
      if (trigger.type !== "schedule") await this.messaging.access(tx, member, trigger.conversationId);
      for (const step of steps) {
        if (step.type === "direct_message") continue;
        const row = await this.messaging.access(tx, member, step.conversationId);
        const rights = this.messaging.rights(member, row);
        if (step.type === "post_message" && !rights.canPost) fail(403, "FORBIDDEN", "You can't post in one of those channels");
        if (step.type === "add_to_channel" && (!rights.canManage || !row.channel || row.channel.type === "PROJECT")) {
          fail(403, "FORBIDDEN", "You can't add people to one of those channels");
        }
      }
    });
  }

  private async act(author: Membership, workflow: Workflow, step: WorkflowStep, subjectId: string | null, values: Record<string, string>) {
    const organizationId = author.organizationId;
    if (step.type === "add_to_channel") {
      if (!subjectId) return;
      await this.db.withTenant(organizationId, async (tx) => {
        const row = await this.messaging.access(tx, author, step.conversationId);
        if (!this.messaging.rights(author, row).canManage) throw new Error("The author no longer manages that channel");
        await tx.conversationMember.createMany({ data: [{ organizationId, conversationId: step.conversationId, memberId: subjectId, lastReadSeq: row.lastSeq }], skipDuplicates: true });
      });
      await this.realtime.added(organizationId, step.conversationId, [subjectId]);
      return;
    }
    let conversationId: string;
    if (step.type === "direct_message") {
      // Writing to yourself would only be noise.
      if (!subjectId || subjectId === author.memberId) return;
      conversationId = await this.direct(author, subjectId);
    } else conversationId = step.conversationId;
    await this.posting.post(author, conversationId, { clientMessageId: randomUUID(), botName: workflow.name, content: textDocument(fill(step.text, values)) });
  }

  private async direct(author: Membership, otherId: string) {
    const { organizationId } = author;
    const ids = [author.memberId, otherId].sort();
    const directKey = ids.join(":");
    const id = await this.db.withTenant(organizationId, async (tx) => {
      const existing = await tx.conversation.findUnique({ where: { organizationId_directKey: { organizationId, directKey } } });
      if (existing) return existing.id;
      const created = await tx.conversation.create({ data: { organizationId, type: "DIRECT", directKey, createdById: author.memberId } });
      await tx.conversationMember.createMany({ data: ids.map((memberId) => ({ organizationId, conversationId: created.id, memberId })) });
      return created.id;
    });
    await this.realtime.added(organizationId, id, ids);
    return id;
  }

  /** Runs one workflow. A failure is recorded on it for its author, and never breaks what triggered it. */
  async run(workflow: Workflow, subjectId: string | null, extra: Record<string, string> = {}) {
    const { organizationId, id } = workflow;
    let error: string | null = null;
    try {
      const context = await this.db.withTenant(organizationId, async (tx) => ({
        author: await this.messaging.membership(tx, organizationId, workflow.createdById),
        subject: subjectId ? await tx.organizationMember.findUnique({ where: { id: subjectId }, select: personSelect }) : null,
      }));
      if (!context.author) throw new Error("Its author is no longer active");
      const values = { ...extra, person: context.subject ? person(context.subject).name : "" };
      for (const step of workflow.steps as unknown as WorkflowStep[]) await this.act(context.author, workflow, step, subjectId, values);
    } catch (e) {
      const response = (e as { getResponse?: () => { message?: string } }).getResponse?.();
      error = (response?.message ?? (e as Error).message).slice(0, 200);
      this.logger.warn(`workflow ${id}: ${error}`);
    }
    await this.db.withTenant(organizationId, (tx) => tx.workflow.updateMany({ where: { id }, data: { lastRunAt: new Date(), lastError: error } }));
    return error;
  }

  private async triggered(organizationId: string, matches: (trigger: WorkflowTrigger) => boolean) {
    const rows = await this.db.withTenant(organizationId, (tx) => tx.workflow.findMany({ where: { enabled: true } }));
    return rows.filter((w) => matches(w.trigger as unknown as WorkflowTrigger));
  }

  async reacted(member: Membership, conversationId: string, emoji: string) {
    const rows = await this.triggered(member.organizationId, (t) => t.type === "reaction" && t.conversationId === conversationId && t.emoji === emoji);
    for (const workflow of rows) await this.run(workflow, member.memberId);
  }

  async joined(organizationId: string, conversationId: string, memberIds: string[]) {
    const rows = await this.triggered(organizationId, (t) => t.type === "member_joined" && t.conversationId === conversationId);
    for (const workflow of rows) for (const memberId of memberIds) await this.run(workflow, memberId);
  }

  /** Runs the scheduled workflows that have come due. The claim makes sure only one server runs each. */
  async runDue(now = new Date()) {
    const due = await this.db.platform.workflow.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, take: 50 });
    for (const workflow of due) {
      const trigger = workflow.trigger as unknown as WorkflowTrigger;
      if (trigger.type !== "schedule") continue;
      const { count } = await this.db.platform.workflow.updateMany({
        where: { id: workflow.id, nextRunAt: workflow.nextRunAt }, data: { nextRunAt: nextRun(trigger, now) },
      });
      if (count) await this.run(workflow, null);
    }
  }
}
