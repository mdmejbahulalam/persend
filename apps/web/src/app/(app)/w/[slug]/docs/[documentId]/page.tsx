"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type DocumentResponse, SAFE_LINK } from "@persend/shared";
import { Alert, Button, Loading } from "@persend/ui";
import { Bold, Code, Heading1, Heading2, Italic, List, ListChecks, ListOrdered, Quote } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Page, useWorkspace } from "../../../../../../components/workspace";
import { api, ApiError, errorMessage } from "../../../../../../lib/api";

function Editor({ document: loaded }: { document: DocumentResponse }) {
  const { org } = useWorkspace();
  const router = useRouter();
  const client = useQueryClient();
  const base = `/organizations/${org.id}/documents/${loaded.id}`;
  const [title, setTitle] = useState(loaded.title);
  const [state, setState] = useState<"saved" | "unsaved" | "saving" | "stale" | "failed">("saved");
  const [error, setError] = useState("");
  const version = useRef(loaded.version);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ title, dirty: false });
  const saving = useRef(false);
  latest.current.title = title;

  const editor = useEditor({
    immediatelyRender: false,
    editable: loaded.canEdit,
    content: loaded.content as object,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: !loaded.canEdit, isAllowedUri: (url) => SAFE_LINK.test(url) } }),
      TaskList, TaskItem.configure({ nested: true }),
    ],
    editorProps: { attributes: { role: "textbox", "aria-label": "Document", "aria-multiline": "true", class: "min-h-96" } },
    onUpdate: () => changed(),
  });
  const headings = useEditorState({
    editor,
    selector: ({ editor }) => (editor?.getJSON().content ?? []).filter((n) => n.type === "heading")
      .map((n) => ({ level: Number(n.attrs?.level), text: n.content?.map((c) => ("text" in c ? c.text : "")).join("") ?? "" })),
  }) ?? [];

  function changed() {
    latest.current.dirty = true;
    setState((s) => (s === "stale" ? s : "unsaved"));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 1200);
  }

  // One save at a time: each carries the version the previous one produced.
  async function save() {
    if (!editor || editor.isDestroyed || saving.current || !latest.current.dirty || !latest.current.title.trim()) return;
    saving.current = true;
    latest.current.dirty = false;
    setState("saving");
    try {
      const result = await api<{ version: number }>(base, { method: "PATCH", body: { title: latest.current.title, content: editor.getJSON(), version: version.current } });
      version.current = result.version;
      setState(latest.current.dirty ? "unsaved" : "saved");
      await client.invalidateQueries({ queryKey: ["org", org.id, "documents"] });
    } catch (e) {
      latest.current.dirty = true;
      setError(errorMessage(e));
      setState(e instanceof ApiError && e.code === "STALE" ? "stale" : "failed");
      saving.current = false;
      return;
    }
    saving.current = false;
    if (latest.current.dirty) void save();
  }

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (latest.current.dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      clearTimeout(timer.current);
    };
  }, []);

  const tools = [
    { label: "Heading", icon: Heading1, run: () => editor?.chain().focus().toggleHeading({ level: 1 }).run() },
    { label: "Subheading", icon: Heading2, run: () => editor?.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: "Bold", icon: Bold, run: () => editor?.chain().focus().toggleBold().run() },
    { label: "Italic", icon: Italic, run: () => editor?.chain().focus().toggleItalic().run() },
    { label: "Code block", icon: Code, run: () => editor?.chain().focus().toggleCodeBlock().run() },
    { label: "Quote", icon: Quote, run: () => editor?.chain().focus().toggleBlockquote().run() },
    { label: "Bulleted list", icon: List, run: () => editor?.chain().focus().toggleBulletList().run() },
    { label: "Numbered list", icon: ListOrdered, run: () => editor?.chain().focus().toggleOrderedList().run() },
    { label: "Checklist", icon: ListChecks, run: () => editor?.chain().focus().toggleTaskList().run() },
  ];
  const status = { saved: "Saved", unsaved: "Unsaved changes", saving: "Saving…", stale: "Not saved", failed: "Not saved" }[state];

  return (
    <Page title={title || "Untitled"} actions={
      <>
        <span role="status" className="text-xs text-muted">{loaded.canEdit ? status : "View only"}</span>
        {loaded.canDelete && (
          <Button variant="ghost" size="sm" className="text-danger" onClick={async () => {
            if (!confirm("Delete this document?")) return;
            try {
              await api(base, { method: "DELETE" });
              latest.current.dirty = false;
              await client.invalidateQueries({ queryKey: ["org", org.id, "documents"] });
              router.push(`/w/${org.slug}/docs`);
            } catch (e) {
              setError(errorMessage(e));
              setState("failed");
            }
          }}>Delete</Button>
        )}
      </>
    }>
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        {(state === "stale" || state === "failed") && <Alert>{error}</Alert>}
        {state === "stale" && <Button variant="secondary" className="self-start" onClick={() => { latest.current.dirty = false; window.location.reload(); }}>Reload (discards your unsaved edits)</Button>}
        {state === "failed" && <Button variant="secondary" className="self-start" onClick={() => void save()}>Try again</Button>}
        {headings.length > 1 && (
          <nav aria-label="Contents" className="rounded-lg border border-border bg-surface p-3 text-[13px]">
            {headings.map((h, i) => (
              <button key={i} type="button" className="block text-left text-secondary hover:underline" style={{ paddingLeft: (h.level - 1) * 12 }}
                onClick={() => window.document.querySelectorAll(".page-doc h1, .page-doc h2, .page-doc h3")[i]?.scrollIntoView({ behavior: "smooth" })}>{h.text || "Untitled section"}</button>
            ))}
          </nav>
        )}
        <input aria-label="Title" value={title} maxLength={120} disabled={!loaded.canEdit} onChange={(e) => { setTitle(e.target.value); changed(); }}
          className="bg-transparent text-2xl font-semibold outline-none" />
        {loaded.canEdit && (
          <div role="toolbar" aria-label="Formatting" className="sticky top-0 z-10 flex flex-wrap gap-0.5 rounded-lg border border-border bg-surface p-1">
            {tools.map(({ label, icon: Icon, run }) => (
              <Button key={label} variant="ghost" size="sm" aria-label={label} onClick={run}><Icon className="size-4" /></Button>
            ))}
          </div>
        )}
        <EditorContent editor={editor} className="rich page-doc rounded-xl border border-border bg-surface p-5 text-[15px]" />
      </div>
    </Page>
  );
}

export default function Route() {
  const { documentId } = useParams<{ documentId: string }>();
  const { org } = useWorkspace();
  const document = useQuery({
    queryKey: ["org", org.id, "document", documentId],
    queryFn: () => api<DocumentResponse>(`/organizations/${org.id}/documents/${documentId}`),
    // Refetching under someone's cursor would replace what they are typing.
    staleTime: Infinity, gcTime: 0, retry: false,
  });
  if (document.data) return <Editor key={documentId} document={document.data} />;
  return <Page title="Document">{document.isError ? <Alert>{errorMessage(document.error)}</Alert> : <Loading />}</Page>;
}
