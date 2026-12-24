"use client";
import Mention from "@tiptap/extension-mention";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import { type AttachmentResponse, type FileResponse, MAX_FILE_BYTES, type PersonRef, type RichNode, SAFE_LINK } from "@persend/shared";
import { Alert, Button, Menu, MenuItem } from "@persend/ui";
import { AlarmClock, BarChart3, Bold, Code, FileCode, Italic, List, Mic, Paperclip, Plus, SendHorizontal, Smile, Video, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useEnterToSend } from "../../lib/messaging";
import { useWorkspace } from "../workspace";
import { useDrafts, useTeams } from "../../lib/collaboration";
import { fileUrl } from "./attachments";
import { COMMANDS, runCommand } from "./commands";
import { ClipDialog, PollDialog, ScheduleDialog, SnippetDialog } from "./composer-tools";
import { EmojiPicker } from "./emoji";

type Suggestion = SuggestionProps<PersonRef, { id: string; label: string }>;

export function Composer({ conversationId, threadRootId, label, people, initial, onSubmit, onCancel, onTyping, onEditLast, autoFocus }: {
  /** Given for new messages: it turns on drafts, commands, polls and scheduling. */
  conversationId?: string;
  threadRootId?: string;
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
  const { org, can } = useWorkspace();
  const client = useQueryClient();
  const teams = useTeams(org.id, can("member.view")).data;
  // People, then teams, then everyone here.
  const mentionable: PersonRef[] = [
    ...people,
    ...(teams ?? []).map((t) => ({ id: t.id, name: t.name, hasAvatar: false })),
    ...[{ id: "channel", name: "channel", hasAvatar: false }, { id: "here", name: "here", hasAvatar: false }],
  ];
  const [tool, setTool] = useState<"emoji" | "poll" | "snippet" | "audio" | "video" | "schedule" | null>(null);
  const [poll, setPoll] = useState<{ question: string; options: string[] }>();
  const [notice, setNotice] = useState("");
  const [typed, setTyped] = useState("");
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The editor is created once, so its handlers read the latest props from here.
  const latest = useRef({ people: mentionable, enter, suggestion, highlight, onSubmit, onCancel, onTyping, onEditLast });
  // Set below, once uploading is defined; pasting and dropping go through it.
  const takeFiles = useRef<(list?: FileList) => boolean>(() => false);
  latest.current = { people: mentionable, enter, suggestion, highlight, onSubmit, onCancel, onTyping, onEditLast };
  const lastTyping = useRef(0);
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
      setTyped(editor.getText());
      setNotice("");
      saveDraft(editor.isEmpty ? null : (editor.getJSON() as RichNode));
      if (editor.isEmpty) { lastTyping.current = 0; latest.current.onTyping?.(false); }
      else if (now - lastTyping.current > 3000) { lastTyping.current = now; latest.current.onTyping?.(true); }
    },
  });
  const empty = useEditorState({ editor, selector: ({ editor }) => !editor?.getText().trim() }) ?? true;

  // A draft follows you to your other devices. It is saved once typing pauses.
  const drafts = useDrafts(org.id);
  const draft = drafts.data?.find((d) => d.conversationId === conversationId && d.threadRootId === (threadRootId ?? null));
  function saveDraft(content: RichNode | null) {
    if (!conversationId) return;
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(async () => {
      try {
        await api(`/organizations/${org.id}/conversations/${conversationId}/draft`, { method: "PUT", body: { content, threadRootId: threadRootId ?? null } });
        await client.invalidateQueries({ queryKey: ["org", org.id, "drafts"] });
      } catch {
        // Losing a draft is not worth interrupting someone who is writing.
      }
    }, 800);
  }
  const restored = useRef(false);
  useEffect(() => {
    if (!editor || restored.current || !drafts.data) return;
    restored.current = true;
    if (draft && editor.isEmpty) editor.commands.setContent(draft.content as object);
  }, [editor, drafts.data, draft]);

  const clear = () => {
    setFiles([]);
    lastTyping.current = 0;
    latest.current.onTyping?.(false);
    editor?.commands.clearContent(true);
    setTyped("");
  };

  async function schedule(when: Date) {
    if (!editor) return;
    await api(`/organizations/${org.id}/conversations/${conversationId}/scheduled-messages`, {
      method: "POST", body: { content: editor.getJSON(), sendAt: when.toISOString() },
    });
    clear();
    clearTimeout(draftTimer.current);
    setNotice("Message scheduled. You'll find it under Later.");
    await client.invalidateQueries({ queryKey: ["org", org.id] });
  }

  async function command(text: string) {
    setUploadError("");
    try {
      const result = await runCommand(text, { orgId: org.id, conversationId: threadRootId ? undefined : conversationId });
      if (result.kind === "error") return setUploadError(result.message);
      clear();
      if (result.kind === "send") latest.current.onSubmit(result.content, []);
      if (result.kind === "done") { setNotice(result.notice); await client.invalidateQueries(); }
      if (result.kind === "poll") { setPoll({ question: result.question, options: result.options }); setTool("poll"); }
    } catch (e) {
      setUploadError(errorMessage(e));
    }
  }

  function pick(open: Suggestion, person: PersonRef) {
    open.command({ id: person.id, label: person.name });
  }
  function submit() {
    if (!editor || (!editor.getText().trim() && !attached.current.length)) return;
    // Two slashes, or a path such as /etc/hosts, are words rather than a command.
    if (conversationId && !latest.current.onCancel && !attached.current.length && /^\/[a-z]+(\s|$)/i.test(editor.getText())) {
      void command(editor.getText());
      return;
    }
    clearTimeout(draftTimer.current);
    latest.current.onSubmit(editor.getJSON() as RichNode, attached.current);
    setFiles([]);
    lastTyping.current = 0;
    latest.current.onTyping?.(false);
    if (!latest.current.onCancel) editor.commands.clearContent(true);
    // Sending removes the draft on the server; this stops the cleared box saving it again.
    clearTimeout(draftTimer.current);
    setTyped("");
    client.setQueryData(["org", org.id, "drafts"], (old: typeof drafts.data) =>
      old?.filter((d) => d.conversationId !== conversationId || d.threadRootId !== (threadRootId ?? null)));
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
      {conversationId && /^\/[a-z]*$/i.test(typed) && (
        <ul aria-label="Commands" className="absolute bottom-full left-2 z-20 mb-1 max-h-64 w-80 overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
          {COMMANDS.filter((c) => `/${c.name}`.startsWith(typed.toLowerCase())).map((c) => (
            <li key={c.name}>
              <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-sidebar"
                onMouseDown={(e) => { e.preventDefault(); editor?.chain().focus().setContent(`/${c.name} `).focus("end").run(); setTyped(`/${c.name} `); }}>
                <span className="block text-[14px]">/{c.name}</span><span className="block text-xs text-muted">{c.help}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <EditorContent editor={editor} className="rich px-3 pt-2.5 text-[15px]" />
      {uploadError && <div className="px-3 pb-1"><Alert>{uploadError}</Alert></div>}
      {notice && <p role="status" className="px-3 text-xs text-muted">{notice}</p>}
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
        <Button variant="ghost" size="sm" aria-label="Insert emoji" onClick={() => setTool("emoji")}><Smile className="size-4" /></Button>
        {conversationId && (
          <Menu side="top" align="start" trigger={<Button variant="ghost" size="sm" aria-label="More options"><Plus className="size-4" /></Button>}>
            {!threadRootId && <MenuItem onSelect={() => { setPoll(undefined); setTool("poll"); }}><BarChart3 className="size-4" />Poll</MenuItem>}
            {canAttach && <MenuItem onSelect={() => setTool("snippet")}><FileCode className="size-4" />Snippet</MenuItem>}
            {canAttach && <MenuItem onSelect={() => setTool("audio")}><Mic className="size-4" />Audio clip</MenuItem>}
            {canAttach && <MenuItem onSelect={() => setTool("video")}><Video className="size-4" />Video clip</MenuItem>}
            {!threadRootId && (
              <MenuItem onSelect={() => (editor?.getText().trim() && !files.length
                ? setTool("schedule")
                : setUploadError(files.length ? "Messages with attachments can't be scheduled." : "Write the message first, then schedule it."))}>
                <AlarmClock className="size-4" />Schedule message
              </MenuItem>
            )}
          </Menu>
        )}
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
      <EmojiPicker open={tool === "emoji"} title="Insert emoji" onClose={() => setTool(null)}
        // After the dialog closes, so that the editor keeps the focus.
        onPick={(value) => setTimeout(() => editor?.chain().focus().insertContent({ type: "text", text: value }).run(), 0)} />
      {conversationId && (
        <>
          <PollDialog open={tool === "poll"} conversationId={conversationId} initial={poll} onClose={() => setTool(null)} />
          <SnippetDialog open={tool === "snippet"} onClose={() => setTool(null)} onAttach={(file) => void upload([file])} />
          <ClipDialog kind={tool === "audio" || tool === "video" ? tool : null} onClose={() => setTool(null)} onAttach={(file) => void upload([file])} />
          <ScheduleDialog open={tool === "schedule"} onClose={() => setTool(null)} onSchedule={schedule} />
        </>
      )}
    </div>
  );
}
