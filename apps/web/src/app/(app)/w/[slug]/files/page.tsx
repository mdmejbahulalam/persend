"use client";
import { PersonLink } from "../../../../../components/person-link";
import { useQuery } from "@tanstack/react-query";
import { type FileResponse, MAX_FILE_BYTES } from "@persend/shared";
import { Alert, Button, EmptyState, Loading } from "@persend/ui";
import { FileText, Image as ImageIcon } from "lucide-react";
import { useRef } from "react";
import { fileSize, fileUrl } from "../../../../../components/chat/attachments";
import { Page, useWorkspace } from "../../../../../components/workspace";
import { api, errorMessage } from "../../../../../lib/api";
import { useAction } from "../../../../../lib/queries";

export default function FilesPage() {
  const { org, can } = useWorkspace();
  const picker = useRef<HTMLInputElement>(null);
  const base = `/organizations/${org.id}`;
  const files = useQuery({ queryKey: ["org", org.id, "files"], queryFn: () => api<FileResponse[]>(`${base}/files`) });
  const keys = [["org", org.id, "files"], ["org", org.id, "saved"]];
  const upload = useAction(async (file: File) => {
    if (file.size > MAX_FILE_BYTES) throw new Error("too large");
    const body = new FormData();
    body.append("file", file);
    await api(`${base}/files`, { method: "POST", body });
  }, keys);
  const save = useAction((fileId: string) => api(`${base}/saved`, { method: "POST", body: { type: "FILE", fileId } }), keys);
  const remove = useAction((id: string) => api(`${base}/files/${id}`, { method: "DELETE" }), keys);
  const error = save.error ?? remove.error;

  return (
    <Page title="Files" actions={can("file.upload") && <Button size="sm" disabled={upload.isPending} onClick={() => picker.current?.click()}>{upload.isPending ? "Uploading…" : "Upload"}</Button>}>
      <input ref={picker} type="file" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ""; }} />
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <p className="text-[13px] text-muted">Files you uploaded, and files shared in your conversations. Up to 10 MB each.</p>
        {upload.isError && <Alert>{upload.error.message === "too large" ? "That file is larger than 10 MB." : errorMessage(upload.error)}</Alert>}
        {Boolean(error) && <Alert>{errorMessage(error)}</Alert>}
        {save.isSuccess && <Alert tone="success">Saved for later.</Alert>}
        {files.isPending && <Loading />}
        {files.isError && <Alert>{errorMessage(files.error)}</Alert>}
        {files.data?.length === 0 && <EmptyState title="No files yet">Upload one here, or attach it to a message.</EmptyState>}
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface empty:hidden">
          {files.data?.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              {f.isImage ? <ImageIcon className="size-4 text-muted" /> : <FileText className="size-4 text-muted" />}
              <span className="min-w-0 flex-1">
                <a href={fileUrl(org.id, f.id)} target="_blank" rel="noopener" download={f.isImage ? undefined : f.name} className="block truncate text-[14px] font-medium hover:underline">{f.name}</a>
                <span className="block text-xs text-muted"><PersonLink id={f.uploader.id}>{f.uploader.name}</PersonLink> · {fileSize(f.sizeBytes)} · {new Date(f.createdAt).toLocaleDateString()}</span>
              </span>
              <Button variant="secondary" size="sm" aria-label={`Save ${f.name}`} onClick={() => save.mutate(f.id)}>Save</Button>
              {f.canDelete && <Button variant="ghost" size="sm" className="text-danger" aria-label={`Delete ${f.name}`} onClick={() => confirm(`Delete ${f.name} for everyone?`) && remove.mutate(f.id)}>Delete</Button>}
            </li>
          ))}
        </ul>
      </div>
    </Page>
  );
}
