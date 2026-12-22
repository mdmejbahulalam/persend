"use client";
import Mention from "@tiptap/extension-mention";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import { type AttachmentResponse, type FileResponse, MAX_FILE_BYTES, type PersonRef, type RichNode, SAFE_LINK } from "@persend/shared";
import { Alert, Button } from "@persend/ui";
import { Bold, Code, Italic, List, Paperclip, SendHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useEnterToSend } from "../../lib/messaging";
import { useWorkspace } from "../workspace";
import { fileUrl } from "./attachments";

type Suggestion = SuggestionProps<PersonRef, { id: string; label: string }>;

export function Composer({ label, people, initial, onSubmit, onCancel, onTyping, onEditLast, autoFocus }: {
  label: string;
  people: PersonRef[];
  initial?: RichNode;
  onSubmit: (content: RichNode, files: AttachmentResponse[]) => void;
  onCancel?: () => void;
  onTyping?: (typing: boolean) => void;
  onEditLast?: () => void;
  autoFocus?: boolean;
}) {
  const { enter, toggle } = useEnterToSend();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [highlight, setHighlight] = useState(0);
  // The editor is created once, so its handlers read the latest props from here.
  const latest = useRef({ people, enter, suggestion, highlight, onSubmit, onCancel, onTyping, onEditLast });
  // Set below, once uploading is defined; pasting and dropping go through it.
  const takeFiles = useRef<(list?: FileList) => boolean>(() => false);
  latest.current = { people, enter, suggestion, highlight, onSubmit, onCancel, onTyping, onEditLast };
  const lastTyping = useRef(0);
  const { org, can } = useWorkspace();
  const [files, setFiles] = useState<AttachmentResponse[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const attached = useRef(files);
  attached.current = files;
  // Editing changes the text only, so attaching is offered for new messages.
  const canAttach = !onCancel && can("file.upload");

  async function upload(list: FileList | File[]) {
    setUploadError("");
    setUploading(true);
    try {
      for (const file of Array.from(list).slice(0, 10 - attached.current.length)) {
        if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 10 MB`);
        const body = new FormData();
        body.append("file", file);
        const saved = await api<FileResponse>(`/organizations/${org.id}/files`, { method: "POST", body });
        setFiles((current) => [...current, saved]);
      }
    } catch (e) {
      setUploadError(e instanceof Error && !("status" in e) ? e.message : errorMessage(e));
    } finally {
      setUploading(false);
    }
  }

  takeFiles.current = (list) => {
    if (!canAttach || !list?.length) return false;
    void upload(list);
    return true;
  };

  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    content: initial,
    extensions: [
      StarterKit.configure({ heading: false, horizontalRule: false, link: { openOnClick: false, isAllowedUri: (url) => SAFE_LINK.test(url) } }),
      Placeholder.configure({ placeholder: label }),
      Mention.configure({
        HTMLAttributes: { class: "mention" },
        suggestion: {
          items: ({ query }) => latest.current.people.filter((p) => p.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6),
          render: () => ({
            onStart: (props: Suggestion) => { setHighlight(0); setSuggestion(props); },
            onUpdate: (props: Suggestion) => { setHighlight(0); setSuggestion(props); },
            onExit: () => setSuggestion(null),
            onKeyDown: ({ event }: SuggestionKeyDownProps) => {
              const { suggestion: open, highlight: index } = latest.current;
              if (!open?.items.length) return false;
              const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
              if (step) setHighlight((index + step + open.items.length) % open.items.length);
              else if (event.key === "Enter" || event.key === "Tab") pick(open, open.items[index]!);
              else return false;
              return true;
            },
          }),
        },
      }),
    ],
    editorProps: {
      attributes: { role: "textbox", "aria-label": label, "aria-multiline": "true", class: "max-h-40 min-h-6 overflow-y-auto" },
      // A copied or dragged picture or file is attached instead of typed. Text pastes as usual.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        // Office programs copy text together with a picture of it; the text is what was meant.
        return data?.getData("text/plain") ? false : takeFiles.current(data?.files);
      },
      handleDrop: (_view, event) => takeFiles.current(event.dataTransfer?.files),
      handleKeyDown: (view, event) => {
        const { suggestion: open, onCancel: cancel, onEditLast: editLast, enter: enterSends } = latest.current;
        if (open?.items.length) return false;
        if (event.key === "Escape" && cancel) { cancel(); return true; }
        if (event.key === "ArrowUp" && editLast && view.state.doc.textContent === "") { editLast(); return true; }
        if (event.key !== "Enter" || event.shiftKey || event.isComposing) return false;
        // In lists and code blocks Enter makes a new line; Ctrl/Cmd+Enter always sends.
        const { $from } = view.state.selection;
        const multiline = Array.from({ length: $from.depth + 1 }, (_, d) => $from.node(d).type.name).some((n) => n === "listItem" || n === "codeBlock");
        if (event.ctrlKey || event.metaKey || (enterSends && !multiline)) { submit(); return true; }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      const now = Date.now();
      if (editor.isEmpty) { lastTyping.current = 0; latest.current.onTyping?.(false); }
      else if (now - lastTyping.current > 3000) { lastTyping.current = now; latest.current.onTyping?.(true); }
    },
  });
  const empty = useEditorState({ editor, selector: ({ editor }) => !editor?.getText().trim() }) ?? true;

  function pick(open: Suggestion, person: PersonRef) {
    open.command({ id: person.id, label: person.name });
  }
  function submit() {
    if (!editor || (!editor.getText().trim() && !attached.current.length)) return;
    latest.current.onSubmit(editor.getJSON() as RichNode, attached.current);
    setFiles([]);
    lastTyping.current = 0;
    latest.current.onTyping?.(false);
    if (!latest.current.onCancel) editor.commands.clearContent(true);
  }
  useEffect(() => () => latest.current.onTyping?.(false), []);

  const format = [
    { label: "Bold", icon: Bold, run: () => editor?.chain().focus().toggleBold().run() },
    { label: "Italic", icon: Italic, run: () => editor?.chain().focus().toggleItalic().run() },
    { label: "Code", icon: Code, run: () => editor?.chain().focus().toggleCode().run() },
    { label: "Bulleted list", icon: List, run: () => editor?.chain().focus().toggleBulletList().run() },
  ];

  return (
    <div className="relative rounded-xl border border-border bg-surface focus-within:border-primary">
      {suggestion && suggestion.items.length > 0 && (
        <ul role="listbox" aria-label="Mention someone" className="absolute bottom-full left-2 z-20 mb-1 w-60 rounded-lg border border-border bg-surface py-1 shadow-lg">
          {suggestion.items.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === highlight}>
              <button type="button" className={`w-full px-3 py-1.5 text-left text-[14px] ${i === highlight ? "bg-sidebar" : ""}`}
                onMouseDown={(e) => { e.preventDefault(); pick(suggestion, p); }}>{p.name}</button>
            </li>
          ))}
        </ul>
      )}
      <EditorContent editor={editor} className="rich px-3 pt-2.5 text-[15px]" />
      {uploadError && <div className="px-3 pb-1"><Alert>{uploadError}</Alert></div>}
      {(files.length > 0 || uploading) && (
        <ul aria-label="Attachments" className="flex flex-wrap gap-1 px-3 pt-1">
          {files.map((f) => (
            <li key={f.id} className="message-in flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element -- private, permission-checked file */}
              {f.isImage && <img src={fileUrl(org.id, f.id)} alt="" className="size-12 rounded object-cover" />}
              {f.name}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}><X className="size-3" /></button>
            </li>
          ))}
          {uploading && <li role="status" className="text-xs text-muted">Uploading…</li>}
        </ul>
      )}
      <div className="flex items-center gap-0.5 px-1.5 pb-1.5 pt-1">
        {canAttach && (
          <>
            <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ""; }} />
            <Button variant="ghost" size="sm" aria-label="Attach file" onClick={() => picker.current?.click()}><Paperclip className="size-4" /></Button>
          </>
        )}
        {format.map(({ label: name, icon: Icon, run }) => (
          <Button key={name} variant="ghost" size="sm" aria-label={name} onClick={run}><Icon className="size-4" /></Button>
        ))}
        <button type="button" onClick={toggle} className="ml-auto hidden px-2 text-xs text-muted hover:text-text sm:block">
          {enter ? "Enter sends · Shift+Enter new line" : "Ctrl+Enter sends"}
        </button>
        <div className="ml-auto flex gap-1 sm:ml-0">
          {onCancel && <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>}
          <Button size="sm" onClick={submit} disabled={uploading || (empty && !files.length)} aria-label={onCancel ? "Save" : "Send"}>
            {onCancel ? "Save" : <SendHorizontal className="size-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
