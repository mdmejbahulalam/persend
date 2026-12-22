// The channel every organization has, and membership changes that follow from organization changes.
import type { TenantTransaction } from "@persend/database";

export const DEFAULT_CHANNEL = "general";

export async function createDefaultChannel(tx: TenantTransaction, organizationId: string, ownerMemberId: string) {
  const conversation = await tx.conversation.create({ data: { organizationId, type: "CHANNEL", createdById: ownerMemberId } });
  await tx.channel.create({
    data: { organizationId, conversationId: conversation.id, type: "PUBLIC", name: DEFAULT_CHANNEL, description: "Everyone in the organization" },
  });
  await tx.conversationMember.create({ data: { organizationId, conversationId: conversation.id, memberId: ownerMemberId, role: "MANAGER" } });
}

export async function joinDefaultChannel(tx: TenantTransaction, organizationId: string, memberId: string) {
  const channel = await tx.channel.findFirst({
    where: { name: DEFAULT_CHANNEL, deletedAt: null }, include: { conversation: true },
  });
  if (!channel) return null;
  const { conversationId } = channel;
  await tx.conversationMember.upsert({
    where: { conversationId_memberId: { conversationId, memberId } },
    create: { organizationId, conversationId, memberId, lastReadSeq: channel.conversation.lastSeq },
    update: {},
  });
  return conversationId;
}
