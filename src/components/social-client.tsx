"use client";
import { useRef, useState, useTransition } from "react";
import { Icon } from "./icon";
import { inboxSuggest } from "@/app/social-actions";

export type MediaItem = { id: number; url: string; mime: string; name: string };

/** Bilder und Videos hochladen (direkt als Datenstrom, mit Fortschritt) und sortieren. */
export function MediaUploader({ clientId, initial }: { clientId: number; initial: MediaItem[] }) {
  const [items, setItems] = useState<MediaItem[]>(initial);
  const [busy, setBusy] = useState<{ name: string; pct: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = (f: File) => new Promise<MediaItem>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/media?client=${clientId}`);
    x.setRequestHeader("content-type", f.type || "application/octet-stream");
    x.setRequestHeader("x-filename", encodeURIComponent(f.name));
    x.upload.onprogress = (e) => { if (e.lengthComputable) setBusy({ name: f.name, pct: Math.round((e.loaded / e.total) * 100) }); };
    x.onload = () => {
      try {
        const j = JSON.parse(x.responseText);
        if (x.status >= 400) reject(new Error(j.error ?? "Upload fehlgeschlagen.")); else resolve(j);
      } catch { reject(new Error("Upload fehlgeschlagen.")); }
    };
    x.onerror = () => reject(new Error("Verbindung unterbrochen."));
    x.send(f);
  });

  async function onFiles(files: FileList | null) {
    if (!files) return;
    setErr(null);
    for (const f of Array.from(files)) {
      setBusy({ name: f.name, pct: 0 });
      try {
        const m = await upload(f);
        setItems((l) => [...l, m]);
      } catch (e) {
        setErr(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(null);
    if (input.current) input.current.value = "";
  }

  const move = (i: number, d: number) => setItems((l) => { const c = [...l]; const [x] = c.splice(i, 1); c.splice(Math.max(0, Math.min(c.length, i + d)), 0, x); return c; });

  return (
    <div className="upl">
      <input type="hidden" name="media" value={items.map((m) => m.id).join(",")} />
      {items.length > 0 && (
        <div className="thumbs">
          {items.map((m, i) => (
            <div className="thumb" key={m.id} title={m.name}>
              {m.mime.startsWith("video/") ? <video src={m.url} muted preload="metadata" /> : <img src={m.url} alt="" />}
              <span className="n">{i + 1}</span>
              <button type="button" aria-label={`${m.name} entfernen`} onClick={() => setItems((l) => l.filter((x) => x.id !== m.id))}><Icon n="x" /></button>
              {i > 0 && <button type="button" style={{ right: 32 }} aria-label="Nach vorne" onClick={() => move(i, -1)}>‹</button>}
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn sm" onClick={() => input.current?.click()} disabled={!!busy}><Icon n="plus" />Bild oder Video hinzufügen</button>
        <span className="note">{busy ? `${busy.name}: ${busy.pct} %` : "JPG für Instagram, MP4 für Videos. Mehrere Bilder ergeben ein Karussell."}</span>
      </div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple hidden onChange={(e) => onFiles(e.target.files)} />
      {err && <p className="note" style={{ color: "var(--red)", margin: 0 }}>{err}</p>}
    </div>
  );
}

/** Antwortfeld mit KI-Vorschlag aus dem Faktenblatt. */
export function ReplyBox({ id, clientId, canSuggest, disabledReason }: { id: number; clientId: number; canSuggest: boolean; disabledReason?: string }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const suggest = () => start(async () => {
    setErr(null);
    const r = await inboxSuggest(id, clientId);
    if (r.text) setText(r.text); else setErr(r.error ?? "Kein Vorschlag.");
  });
  return (
    <>
      <textarea className="in" name="text" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={disabledReason ?? "Antwort schreiben"} disabled={!!disabledReason} required />
      <div className="acts" style={{ marginTop: 8 }}>
        <button className="btn pri" type="submit" disabled={!!disabledReason || !text.trim()}><Icon n="send" />Antworten</button>
        {canSuggest && !disabledReason && <button className="btn" type="button" onClick={suggest} disabled={pending}>{pending ? <><Icon n="clock" />Schreibt…</> : <><Icon n="pen" />Vorschlag</>}</button>}
      </div>
      {err && <p className="note" style={{ color: "var(--red)" }}>{err}</p>}
    </>
  );
}

/** Zeichenzähler fürs Beitragsfeld (Instagram max. 2.200 Zeichen, 30 Hashtags). */
export function CaptionField({ initial }: { initial: string }) {
  const [v, setV] = useState(initial);
  const tags = (v.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
  return (
    <label>Text
      <textarea className="in" name="caption" rows={8} value={v} onChange={(e) => setV(e.target.value)} />
      <span className="note" style={{ color: v.length > 2200 || tags > 30 ? "var(--red)" : undefined }}>{v.length} / 2.200 Zeichen · {tags} / 30 Hashtags (Instagram-Grenzen)</span>
    </label>
  );
}
