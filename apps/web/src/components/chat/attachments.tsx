"use client";
import type { AttachmentResponse } from "@persend/shared";
import { FileText } from "lucide-react";
import { useWorkspace } from "../workspace";

export const fileSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const fileUrl = (orgId: string, fileId: string) => `/api/v1/organizations/${orgId}/files/${fileId}/content`;

export function Attachments({ files }: { files: AttachmentResponse[] }) {
  const { org } = useWorkspace();
  if (!files.length) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id}>
          <a href={fileUrl(org.id, f.id)} target="_blank" rel="noopener" download={f.isImage ? undefined : f.name}
            className="block rounded-lg border border-border bg-surface p-2 hover:border-primary">
            {f.isImage ? (
              // eslint-disable-next-line @next/next/no-img-element -- private, permission-checked file
              <img src={fileUrl(org.id, f.id)} alt={f.name} className="max-h-60 max-w-full rounded" />
            ) : (
              <span className="flex items-center gap-2 text-[14px]">
                <FileText className="size-4 text-muted" />{f.name}<span className="text-xs text-muted">{fileSize(f.sizeBytes)}</span>
              </span>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}
