"use client";
import { CHANNEL_COLORS, type ConversationResponse } from "@persend/shared";
import { Alert, Button } from "@persend/ui";
import { useRef } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";
import { useWorkspace } from "../workspace";
import { COLOR_CLASS, ConversationIcon } from "./conversation-icon";

/** Cuts the middle square out of a photo and shrinks it, so any size of picture can be used. */
async function thumbnail(file: File) {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error("That file isn't a picture");
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(side, 256);
  canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((done, failed) => canvas.toBlob((b) => (b ? done(b) : failed(new Error("Couldn't read that picture"))), "image/png"));
}

export function Appearance({ conversation }: { conversation: ConversationResponse }) {
  const { org } = useWorkspace();
  const base = `/organizations/${org.id}/conversations/${conversation.id}`;
  const keys = [["org", org.id]];
  const picker = useRef<HTMLInputElement>(null);
  const color = useAction((value: string | null) => api(base, { method: "PATCH", body: { color: value } }), keys);
  const upload = useAction(async (file: File) => {
    const body = new FormData();
    body.append("file", await thumbnail(file), "picture.png");
    await api(`${base}/picture`, { method: "PUT", body });
  }, keys);
  const remove = useAction(() => api(`${base}/picture`, { method: "DELETE" }), keys);
  const error = color.error ?? upload.error ?? remove.error;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-semibold">Appearance</h3>
      {Boolean(error) && <Alert>{error instanceof Error && !("status" in error) ? error.message : errorMessage(error)}</Alert>}
      <div className="flex items-center gap-2">
        <ConversationIcon conversation={conversation} className="size-10" />
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label="Choose a picture"
          onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ""; }} />
        <Button variant="secondary" size="sm" disabled={upload.isPending} onClick={() => picker.current?.click()}>{upload.isPending ? "Uploading…" : "Upload picture"}</Button>
        {conversation.picture && <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>Remove</Button>}
      </div>
      {conversation.channel && (
        <div role="group" aria-label="Channel colour" className="flex flex-wrap items-center gap-1.5">
          {CHANNEL_COLORS.map((c) => (
            <button key={c} type="button" aria-label={c} aria-pressed={conversation.channel!.color === c} onClick={() => color.mutate(c)}
              className={`size-6 rounded-full ${COLOR_CLASS[c].fill} aria-pressed:ring-2 aria-pressed:ring-text aria-pressed:ring-offset-2 aria-pressed:ring-offset-surface`} />
          ))}
          <Button variant="ghost" size="sm" onClick={() => color.mutate(null)}>Default</Button>
        </div>
      )}
    </section>
  );
}
