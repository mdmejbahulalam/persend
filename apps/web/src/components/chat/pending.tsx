"use client";
import { Button } from "@persend/ui";
import { type Outgoing, useSend } from "../../lib/messaging";
import { useWorkspace } from "../workspace";
import { RichText } from "./rich-text";

export function Pending({ items }: { items: Outgoing[] }) {
  const { org } = useWorkspace();
  const { retry, discard } = useSend(org.id);
  return items.map((item) => (
    <div key={item.clientMessageId} className="message-in px-2 py-1.5 pl-14 text-[15px]">
      <div className="opacity-60"><RichText node={item.content} />{item.files.map((f) => <p key={f.id} className="text-xs">📎 {f.name}</p>)}</div>
      {item.error ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
          Not sent: {item.error}
          <Button variant="secondary" size="sm" onClick={() => retry(item)}>Retry</Button>
          <Button variant="ghost" size="sm" onClick={() => discard(item.clientMessageId)}>Discard</Button>
        </p>
      ) : <p className="text-xs text-muted">Sending…</p>}
    </div>
  ));
}
