"use client";
import { Alert, Button, Dialog, Input, Textarea } from "@persend/ui";
import { Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { dateTime, laterChoices } from "../../lib/collaboration";
import { useWorkspace } from "../workspace";

export function PollDialog({ open, conversationId, initial, onClose }: {
  open: boolean; conversationId: string; initial?: { question: string; options: string[] }; onClose: () => void;
}) {
  const { org } = useWorkspace();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Retrying after a lost reply must not create a second poll.
  const id = useRef(crypto.randomUUID());
  useEffect(() => {
    if (!open) return;
    id.current = crypto.randomUUID();
    setQuestion(initial?.question ?? "");
    setOptions(initial && initial.options.length > 1 ? initial.options : ["", ""]);
    setMultiple(false);
    setError("");
  }, [open, initial]);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  return (
    <Dialog open={open} title="Create a poll" onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await api(`/organizations/${org.id}/conversations/${conversationId}/polls`, { method: "POST", body: { clientMessageId: id.current, question, options: filled, multiple } });
          onClose();
        } catch (x) {
          setError(errorMessage(x));
        } finally {
          setBusy(false);
        }
      }}>
        {error && <Alert>{error}</Alert>}
        <Input label="Question" required maxLength={200} value={question} onChange={(e) => setQuestion(e.target.value)} />
        {options.map((option, i) => (
          <Input key={i} label={`Choice ${i + 1}`} maxLength={80} value={option} onChange={(e) => setOptions(options.map((o, j) => (j === i ? e.target.value : o)))} />
        ))}
        {options.length < 10 && <Button variant="ghost" size="sm" className="self-start" onClick={() => setOptions([...options, ""])}>Add a choice</Button>}
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} />Allow more than one choice</label>
        <Button type="submit" disabled={busy || !question.trim() || filled.length < 2}>Post poll</Button>
      </form>
    </Dialog>
  );
}

export function SnippetDialog({ open, onClose, onAttach }: { open: boolean; onClose: () => void; onAttach: (file: File) => void }) {
  const [name, setName] = useState("snippet.txt");
  const [text, setText] = useState("");
  return (
    <Dialog open={open} title="Code or text snippet" onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => {
        e.preventDefault();
        onAttach(new File([text], name.trim() || "snippet.txt", { type: "text/plain" }));
        setText("");
        onClose();
      }}>
        <Input label="File name" maxLength={80} value={name} hint="The ending sets the kind, such as .js or .py" onChange={(e) => setName(e.target.value)} />
        <Textarea label="Content" required rows={10} className="font-mono text-[13px]" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={!text.trim()}>Attach snippet</Button>
      </form>
    </Dialog>
  );
}

const MAX_SECONDS = 120;

/** Records a short clip and hands it over as a file. Nothing is kept until it is attached. */
export function ClipDialog({ kind, onClose, onAttach }: { kind: "audio" | "video" | null; onClose: () => void; onAttach: (file: File) => void }) {
  const [state, setState] = useState<"ready" | "recording" | "done">("ready");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ url: string; file: File } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const live = useRef<HTMLVideoElement>(null);

  const release = () => {
    const current = recorder.current;
    recorder.current = null;
    if (current) {
      current.onstop = null;
      if (current.state !== "inactive") current.stop();
      current.stream.getTracks().forEach((t) => t.stop());
    }
  };
  useEffect(() => {
    setState("ready");
    setSeconds(0);
    setError("");
    setPreview(null);
    return release;
  }, [kind]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    if (state !== "recording") return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);
  useEffect(() => {
    if (seconds >= MAX_SECONDS && recorder.current?.state === "recording") recorder.current.stop();
  }, [seconds]);

  async function start() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === "video" ? { width: 640 } : false });
      const type = [`${kind}/webm`, `${kind}/mp4`].find((t) => MediaRecorder.isTypeSupported(t));
      // Low rates keep two minutes comfortably inside the upload limit.
      const next = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 500_000, audioBitsPerSecond: 48_000 });
      const chunks: Blob[] = [];
      next.ondataavailable = (e) => chunks.push(e.data);
      next.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = next.mimeType.split(";")[0] || `${kind}/webm`;
        const file = new File(chunks, `${kind}-clip.${mime.endsWith("mp4") ? "mp4" : "webm"}`, { type: mime });
        setPreview({ url: URL.createObjectURL(file), file });
        setState("done");
      };
      recorder.current = next;
      next.start();
      setState("recording");
      setSeconds(0);
      if (live.current) live.current.srcObject = stream;
    } catch {
      setError(`Your ${kind === "video" ? "camera or microphone" : "microphone"} could not be opened. Check the permission and try again.`);
    }
  }

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <Dialog open={kind !== null} title={kind === "video" ? "Record a video clip" : "Record an audio clip"} onClose={() => { release(); onClose(); }}>
      <div className="flex flex-col gap-3">
        {error && <Alert>{error}</Alert>}
        {kind === "video" && state !== "done" && <video ref={live} autoPlay muted playsInline className="max-h-60 w-full rounded-lg bg-black" />}
        {state === "recording" && <p role="status" className="text-[14px] text-danger">Recording {clock} of 2:00</p>}
        {preview && (kind === "video"
          ? <video src={preview.url} controls className="max-h-60 w-full rounded-lg bg-black" />
          : <audio src={preview.url} controls className="w-full" />)}
        <div className="flex gap-2">
          {state === "ready" && <Button onClick={start}>Start recording</Button>}
          {state === "recording" && <Button onClick={() => recorder.current?.stop()}><Square className="size-4" />Stop</Button>}
          {state === "done" && preview && (
            <>
              <Button onClick={() => { onAttach(preview.file); onClose(); }}>Attach clip</Button>
              <Button variant="secondary" onClick={() => { setPreview(null); setState("ready"); }}>Record again</Button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function ScheduleDialog({ open, onClose, onSchedule }: { open: boolean; onClose: () => void; onSchedule: (when: Date) => Promise<void> }) {
  const [custom, setCustom] = useState("");
  const [error, setError] = useState("");
  const choose = async (when: Date) => {
    setError("");
    try {
      await onSchedule(when);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  useEffect(() => { if (open) { setCustom(local(new Date(Date.now() + 3600_000))); setError(""); } }, [open]);
  return (
    <Dialog open={open} title="Schedule message" onClose={onClose}>
      <div className="flex flex-col gap-2">
        {error && <Alert>{error}</Alert>}
        {open && laterChoices().map((c) => (
          <Button key={c.label} variant="secondary" onClick={() => choose(c.date)}>{c.label} · {dateTime(c.date.toISOString())}</Button>
        ))}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void choose(new Date(custom)); }}>
          <div className="flex-1"><Input label="Another time" type="datetime-local" required value={custom} onChange={(e) => setCustom(e.target.value)} /></div>
          <Button type="submit">Schedule</Button>
        </form>
      </div>
    </Dialog>
  );
}
