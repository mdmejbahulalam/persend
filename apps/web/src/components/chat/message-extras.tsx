"use client";
import type { MessageResponse } from "@persend/shared";
import { Alert, Button, Dialog, Input, Select } from "@persend/ui";
import { useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useConversations } from "../../lib/messaging";
import { useWorkspace } from "../workspace";

export function PollView({ message, names }: { message: MessageResponse; names: Map<string, string> }) {
  const { org, can } = useWorkspace();
  const [error, setError] = useState("");
  const poll = message.poll!;
  const self = org.membership.memberId;
  const base = `/organizations/${org.id}/messages/${message.id}/poll`;
  const voters = new Set(poll.options.flatMap((o) => o.memberIds)).size;
  const act = async (path: string, method: string, body?: unknown) => {
    setError("");
    try {
      await api(`${base}/${path}`, { method, body });
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="mt-1 flex max-w-md flex-col gap-1">
      {poll.options.map((option, i) => {
        const mine = option.memberIds.includes(self);
        const share = voters ? Math.round((option.memberIds.length / voters) * 100) : 0;
        return (
          <button key={i} type="button" aria-pressed={mine} disabled={poll.closed || !can("message.send")}
            title={option.memberIds.map((id) => names.get(id) ?? "Someone").join(", ")}
            onClick={() => act("vote", "PUT", { option: i, on: !mine })}
            className={`relative overflow-hidden rounded-md border px-3 py-1.5 text-left text-[14px] ${mine ? "border-primary" : "border-border"}`}>
            <span aria-hidden className="absolute inset-y-0 left-0 bg-primary/12" style={{ width: `${share}%` }} />
            <span className="relative flex justify-between gap-3"><span>{option.text}</span><span className="text-muted">{option.memberIds.length}</span></span>
          </button>
        );
      })}
      <p className="flex items-center gap-2 text-xs text-muted">
        {voters} {voters === 1 ? "person" : "people"} voted{poll.multiple && " · choose any number"}{poll.closed && " · closed"}
        {!poll.closed && (message.sender.id === self || can("message.moderate")) && (
          <Button variant="ghost" size="sm" onClick={() => act("close", "POST")}>Close poll</Button>
        )}
      </p>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

export function LinkPreviews({ previews }: { previews: MessageResponse["linkPreviews"] }) {
  return previews.map((p) => (
    <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer nofollow"
      className="mt-1 block max-w-lg border-l-4 border-border py-0.5 pl-3 hover:border-primary">
      {p.site && <span className="block text-xs text-muted">{p.site}</span>}
      <span className="block text-[14px] font-medium text-secondary">{p.title}</span>
      {p.description && <span className="line-clamp-2 text-[13px] text-muted">{p.description}</span>}
    </a>
  ));
}

export function ForwardDialog({ message, open, onClose }: { message: MessageResponse; open: boolean; onClose: () => void }) {
  const { org } = useWorkspace();
  const conversations = useConversations(org.id);
  const [target, setTarget] = useState("");
  const [comment, setComment] = useState("");
  const [state, setState] = useState<{ error?: string; sent?: boolean }>({});
  const id = useRef<string>(undefined);
  const options = conversations.data?.filter((c) => c.joined && c.canPost) ?? [];
  const close = () => { setTarget(""); setComment(""); setState({}); id.current = undefined; onClose(); };
  return (
    <Dialog open={open} title="Forward message" onClose={close}>
      {state.sent ? (
        <p role="status" className="text-[14px]">Forwarded.</p>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          id.current ??= crypto.randomUUID();
          try {
            await api(`/organizations/${org.id}/messages/${message.id}/forward`, { method: "POST", body: { conversationId: target, comment: comment || undefined, clientMessageId: id.current } });
            setState({ sent: true });
          } catch (x) {
            setState({ error: errorMessage(x) });
          }
        }}>
          {state.error && <Alert>{state.error}</Alert>}
          <Select label="Send to" required value={target} onChange={(e) => { setTarget(e.target.value); id.current = undefined; }}>
            <option value="">Choose a conversation</option>
            {options.map((c) => <option key={c.id} value={c.id}>{c.channel ? `#${c.name}` : c.name}</option>)}
          </Select>
          <Input label="Add a comment (optional)" maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
          <Button type="submit" disabled={!target}>Forward</Button>
        </form>
      )}
    </Dialog>
  );
}
