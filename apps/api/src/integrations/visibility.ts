/** Channels everyone in the organization can see. Only these leave through exports, webhooks and API keys. */
export const OPEN_CHANNEL = { type: { in: ["PUBLIC", "ANNOUNCEMENT"] as ("PUBLIC" | "ANNOUNCEMENT")[] }, deletedAt: null };
