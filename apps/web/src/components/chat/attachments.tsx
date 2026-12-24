"use client";
import type { AttachmentResponse } from "@persend/shared";
import { FileText } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "../workspace";

export const fileSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const fileUrl = (orgId: string, fileId: string) => `/api/v1/organizations/${orgId}/files/${fileId}/content`;

const TEXT_FILE = /\.(txt|md|json|jsx?|tsx?|py|rb|go|rs|java|c|cpp|cs|css|html|xml|ya?ml|sh|sql|log|csv)$/i;

/** A look inside a small text file. The content is shown as words, never run or rendered. */
function Snippet({ url, name }: { url: string; name: string }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="max-w-xl">
      <button type="button" className="text-xs text-secondary" aria-expanded={text !== null}
        onClick={async () => {
          if (text !== null) return setText(null);
          const res = await fetch(url).catch(() => null);
          if (res?.ok) setText(await res.text());
          else setFailed(true);
        }}>{text === null ? `Show ${name}` : "Hide"}</button>
      {failed && <span role="alert" className="text-xs text-danger"> Couldn't open it.</span>}
      {text !== null && <pre className="max-h-72 overflow-auto rounded-md bg-sidebar p-2 text-[13px]"><code>{text}</code></pre>}
    </div>
  );
}

export function Attachments({ files }: { files: AttachmentResponse[] }) {
  const { org } = useWorkspace();
  if (!files.length) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id}>
          {f.media === "audio" ? <audio controls preload="metadata" src={fileUrl(org.id, f.id)} aria-label={f.name} />
          : f.media === "video" ? <video controls preload="metadata" src={fileUrl(org.id, f.id)} aria-label={f.name} className="max-h-72 max-w-full rounded-lg bg-black" />
          : <a href={fileUrl(org.id, f.id)} target="_blank" rel="noopener" download={f.isImage ? undefined : f.name}
            className="block rounded-lg border border-border bg-surface p-2 hover:border-primary">
            {f.isImage ? (
              // eslint-disable-next-line @next/next/no-img-element -- private, permission-checked file
              <img src={fileUrl(org.id, f.id)} alt={f.name} className="max-h-60 max-w-full rounded" />
            ) : (
              <span className="flex items-center gap-2 text-[14px]">
                <FileText className="size-4 text-muted" />{f.name}<span className="text-xs text-muted">{fileSize(f.sizeBytes)}</span>
              </span>
            )}
          </a>}
          {!f.isImage && !f.media && TEXT_FILE.test(f.name) && f.sizeBytes <= 100 * 1024 && <Snippet url={fileUrl(org.id, f.id)} name={f.name} />}
        </li>
      ))}
    </ul>
  );
}
