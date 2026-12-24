"use client";
import { useQueryClient } from "@tanstack/react-query";
import { type MessageResponse, type PersonRef, plainText } from "@persend/shared";
import { Alert, Avatar, Button, Dialog, Menu, MenuItem, MenuSeparator } from "@persend/ui";
import { MessageSquare, MoreHorizontal, Pin, SmilePlus } from "lucide-react";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { arrived, useLive } from "../../lib/live";
import { PersonLink } from "../person-link";
import { PRESENCE, useWorkspace } from "../workspace";
import { Attachments } from "./attachments";
import { dateTime, laterChoices } from "../../lib/collaboration";
import { Composer } from "./composer";
import { Emoji, EmojiPicker } from "./emoji";
import { ForwardDialog, LinkPreviews, PollView } from "./message-extras";
import { RichText } from "./rich-text";

const EMOJI = ["👍", "❤️", "😂", "🎉", "👀", "✅"];
export const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export function PersonAvatar({ person, showPresence, className }: { person: PersonRef; showPresence?: boolean; className?: string }) {
  const { org } = useWorkspace();
  const state = useLive((s) => s.presence[person.id]);
  return (
    <Avatar name={person.name} className={className}
      src={person.hasAvatar ? `/api/v1/organizations/${org.id}/members/${person.id}/avatar` : undefined}
      presence={showPresence && state ? PRESENCE[state]!.presence : undefined} />
  );
}

export function Message({ message, people, canPost, editing, onEdit, onOpenThread }: {
  message: MessageResponse;
  people: PersonRef[];
  canPost: boolean;
  editing: boolean;
  onEdit: (id: string | null) => void;
  onOpenThread?: (rootId: string) => void;
}) {
  const { org, can } = useWorkspace();
  const [error, setError] = useState("");
  const [isNew] = useState(() => arrived.has(message.id));
  const client = useQueryClient();
  const base = `/organizations/${org.id}/messages/${message.id}`;
  const mine = message.sender.id === org.membership.memberId;
  const names = new Map(people.map((p) => [p.id, p.name]));

  async function act(path: string, method: string, body?: unknown) {
    setError("");
    try {
      await api(`${base}${path}`, { method, body });
      // The live update normally arrives first; this covers a dropped connection.
      if (!useLive.getState().connected) await client.invalidateQueries({ queryKey: ["org", org.id] });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const [saved, setSaved] = useState(false);
  const [picking, setPicking] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [reminder, setReminder] = useState("");
  const [reminding, setReminding] = useState(false);
  async function remind(when: Date) {
    setError("");
    try {
      await api(`/organizations/${org.id}/reminders`, { method: "POST", body: { messageId: message.id, remindAt: when.toISOString() } });
      setReminder(`Reminder set for ${dateTime(when.toISOString())}.`);
      await client.invalidateQueries({ queryKey: ["org", org.id, "reminders"] });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function save() {
    setError("");
    try {
      await api(`/organizations/${org.id}/saved`, { method: "POST", body: { type: "MESSAGE", messageId: message.id } });
      setSaved(true);
      await client.invalidateQueries({ queryKey: ["org", org.id, "saved"] });
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const reacted = (emoji: string) => message.reactions.find((r) => r.emoji === emoji)?.memberIds.includes(org.membership.memberId) ?? false;
  const react = (emoji: string) => act("/reactions", "PUT", { emoji, on: !reacted(emoji) });
  const deleted = message.deletedAt !== null;

  return (
    <article aria-label={`${message.sender.name} at ${time(message.createdAt)}`} className={`group relative flex gap-3 rounded-lg px-2 py-1.5 hover:bg-sidebar ${isNew ? "message-in" : ""}`}>
      {message.botName
        ? <Avatar name={message.botName} className="mt-0.5 self-start" />
        : <PersonLink id={message.sender.id} className="mt-0.5 self-start" decorative><PersonAvatar person={message.sender} /></PersonLink>}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          {message.botName ? (
            <>
              <span className="text-[14px] font-semibold">{message.botName}</span>
              <span className="rounded bg-sidebar px-1 text-[10px] font-semibold text-muted" title={`Added by ${message.sender.name}`}>APP</span>
            </>
          ) : <PersonLink id={message.sender.id} className="text-[14px] font-semibold hover:underline">{message.sender.name}</PersonLink>}
          <time dateTime={message.createdAt} className="text-xs text-muted">{time(message.createdAt)}</time>
          {message.pinned && <span className="inline-flex items-center gap-1 text-xs text-muted"><Pin className="size-3" />Pinned</span>}
        </p>
        {deleted ? (
          <p className="text-[14px] text-muted italic">This message was deleted.</p>
        ) : editing ? (
          <Composer label="Edit message" people={people} initial={message.content!} autoFocus onCancel={() => onEdit(null)}
            onSubmit={(content) => { onEdit(null); void act("", "PATCH", { content }); }} />
        ) : (
          <div className="text-[15px]">
            {message.forwardedFrom && (
              <p className="text-xs text-muted">Forwarded from {message.forwardedFrom.sender}{message.forwardedFrom.conversation && ` in #${message.forwardedFrom.conversation}`}</p>
            )}
            {message.poll ? <><p className="font-medium">{message.poll.question}</p><PollView message={message} names={names} /></> : <RichText node={message.content!} />}
            {message.editedAt && <span className="text-xs text-muted">(edited)</span>}
            <Attachments files={message.attachments} />
            <LinkPreviews previews={message.linkPreviews} />
          </div>
        )}
        {error && <Alert>{error}</Alert>}
        {saved && <p role="status" className="text-xs text-muted">Saved for later.</p>}
        {reminder && <p role="status" className="text-xs text-muted">{reminder}</p>}
        {message.reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {message.reactions.map((r) => (
              <button key={r.emoji} onClick={() => react(r.emoji)} aria-pressed={reacted(r.emoji)}
                aria-label={`${r.emoji} ${r.memberIds.length}`} title={r.memberIds.map((id) => names.get(id) ?? "Someone").join(", ")}
                className={`rounded-full border px-2 py-0.5 text-xs ${reacted(r.emoji) ? "border-primary bg-primary/12" : "border-border bg-surface"}`}>
                <Emoji value={r.emoji} /> {r.memberIds.length}
              </button>
            ))}
          </div>
        )}
        {onOpenThread && message.replyCount > 0 && (
          <button onClick={() => onOpenThread(message.id)} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-secondary">
            <MessageSquare className="size-3.5" />{message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
          </button>
        )}
      </div>
      {!deleted && !editing && (
        <div className="absolute top-1 right-2 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
          <Menu align="end" trigger={<Button variant="secondary" size="sm" aria-label="Message actions"><MoreHorizontal className="size-4" /></Button>}>
            {can("message.send") && (
              <div className="flex gap-0.5 px-1">
                {EMOJI.map((emoji) => <MenuItem key={emoji} aria-label={`React ${emoji}`} onSelect={() => react(emoji)}>{emoji}</MenuItem>)}
                <MenuItem aria-label="More reactions" onSelect={() => setPicking(true)}><SmilePlus className="size-4" /></MenuItem>
              </div>
            )}
            {onOpenThread && <MenuItem onSelect={() => onOpenThread(message.id)}>Reply in thread</MenuItem>}
            <MenuItem onSelect={() => navigator.clipboard.writeText(plainText(message.content!))}>Copy text</MenuItem>
            <MenuItem onSelect={save}>Save for later</MenuItem>
            {can("message.send") && <MenuItem onSelect={() => setForwarding(true)}>Forward…</MenuItem>}
            <MenuItem onSelect={() => setReminding(true)}>Remind me…</MenuItem>
            {canPost && <MenuItem onSelect={() => act("/pin", "PUT", { on: !message.pinned })}>{message.pinned ? "Unpin" : "Pin"}</MenuItem>}
            {(mine || can("message.moderate")) && <MenuSeparator />}
            {mine && canPost && <MenuItem onSelect={() => onEdit(message.id)}>Edit</MenuItem>}
            {(mine || can("message.moderate")) && <MenuItem onSelect={() => confirm("Delete this message?") && act("", "DELETE")}>Delete</MenuItem>}
          </Menu>
        </div>
      )}
      <EmojiPicker open={picking} title="Add a reaction" onClose={() => setPicking(false)} onPick={(value) => { if (!reacted(value)) void react(value); }} />
      {reminding && (
        <Dialog open title="Remind me about this" onClose={() => setReminding(false)}>
          <div className="flex flex-col gap-2">
            {laterChoices().map((c) => <Button key={c.label} variant="secondary" onClick={() => { setReminding(false); void remind(c.date); }}>{c.label}</Button>)}
          </div>
        </Dialog>
      )}
      {forwarding && <ForwardDialog message={message} open onClose={() => setForwarding(false)} />}
    </article>
  );
}
