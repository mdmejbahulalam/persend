// Slash commands, handled before anything is sent. They are shortcuts to things the app can
// already do, so the server needs nothing extra.
import type { RichNode } from "@persend/shared";
import { api } from "../../lib/api";

export const COMMANDS = [
  { name: "remind", usage: "/remind 30m Call the client", help: "Remind yourself here: 30m, 2h or 3d" },
  { name: "poll", usage: '/poll "Lunch?" "Rice" "Noodles"', help: "Start a poll", needsConversation: true },
  { name: "status", usage: "/status 🎧 Focusing", help: "Set your status" },
  { name: "away", usage: "/away", help: "Show yourself as away" },
  { name: "active", usage: "/active", help: "Show yourself as available" },
  { name: "dnd", usage: "/dnd", help: "Show do not disturb" },
  { name: "topic", usage: "/topic Release week", help: "Change the channel topic", needsConversation: true },
  { name: "shrug", usage: "/shrug no idea", help: "Add ¯\\_(ツ)_/¯" },
  { name: "me", usage: "/me is heading out", help: "Say what you are doing" },
];

export type CommandResult =
  | { kind: "send"; content: RichNode }
  | { kind: "poll"; question: string; options: string[] }
  | { kind: "done"; notice: string }
  | { kind: "error"; message: string };

const line = (text: string, italic = false): RichNode => ({
  type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text, ...(italic && { marks: [{ type: "italic" }] }) }] }],
});
const UNIT: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

export async function runCommand(text: string, context: { orgId: string; conversationId?: string }): Promise<CommandResult> {
  const [, name = "", rest = ""] = /^\/(\S*)\s*([\s\S]*)$/.exec(text.trim()) ?? [];
  const command = COMMANDS.find((c) => c.name === name.toLowerCase());
  if (!command) return { kind: "error", message: `There's no command /${name}` };
  if (command.needsConversation && !context.conversationId) return { kind: "error", message: `/${command.name} doesn't work in a thread` };
  const usage: CommandResult = { kind: "error", message: `Try: ${command.usage}` };
  const status = (body: object) => api("/me/status", { method: "PUT", body });

  switch (command.name) {
    case "shrug": return { kind: "send", content: line(`${rest} ¯\\_(ツ)_/¯`.trim()) };
    case "me": return rest ? { kind: "send", content: line(rest, true) } : usage;
    case "poll": {
      const [question, ...options] = [...rest.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1]!);
      return { kind: "poll", question: question ?? rest, options };
    }
    case "away": case "active": case "dnd": {
      const value = command.name === "away" ? "AWAY" : command.name === "dnd" ? "DND" : "AVAILABLE";
      await status({ status: value, customText: null });
      return { kind: "done", notice: "Status updated" };
    }
    case "status": {
      const [, emoji, words = ""] = /^(\p{Extended_Pictographic}\S*)?\s*([\s\S]*)$/u.exec(rest) ?? [];
      if (!emoji && !words) return usage;
      await status({ status: null, customText: words.slice(0, 100) || null, emoji: emoji ?? null });
      return { kind: "done", notice: "Status updated" };
    }
    case "topic": {
      await api(`/organizations/${context.orgId}/conversations/${context.conversationId}`, { method: "PATCH", body: { topic: rest || null } });
      return { kind: "done", notice: "Topic updated" };
    }
    case "remind": {
      const [, amount, unit, note = ""] = /^(\d{1,3})\s*([mhd])\b\s*([\s\S]*)$/i.exec(rest) ?? [];
      if (!amount || !context.conversationId) return usage;
      const remindAt = new Date(Date.now() + Number(amount) * UNIT[unit!.toLowerCase()]!).toISOString();
      await api(`/organizations/${context.orgId}/reminders`, { method: "POST", body: { conversationId: context.conversationId, remindAt, note: note.slice(0, 200) || undefined } });
      return { kind: "done", notice: "Reminder set" };
    }
    default: return usage;
  }
}
