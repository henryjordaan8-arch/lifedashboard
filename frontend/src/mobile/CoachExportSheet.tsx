import { useState } from "react";
import { createPortal } from "react-dom";
import { buildCoachExport } from "./coachExport";

const DAYS = [14, 28, 56] as const;

/** Phone: Export for coach (coachExport.ts). Fetches the window from Garmin, then copies it as a ```json block. */
export function CoachExportSheet({ syncedUntil, onClose }: { syncedUntil: string | null; onClose: () => void }) {
  const [days, setDays] = useState<(typeof DAYS)[number]>(28);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const busy = progress != null && text == null && error == null;

  const build = async () => {
    setText(null);
    setError(null);
    setCopied(false);
    setProgress([0, 1]);
    try {
      setText(await buildCoachExport(days, syncedUntil, (d, t) => setProgress([d, t])));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const fenced = text ? "```json\n" + text + "\n```" : "";
  const kb = text ? new Blob([fenced]).size / 1024 : 0;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fenced);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = fenced;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
  };

  return createPortal(
    <div className="login-page settings-page" role="dialog" aria-modal="true" aria-label="Export for coach">
      <div className="card login-card settings-card ph-coach">
        <h1>Export for coach</h1>
        <p className="muted">
          Sleep, HRV, readiness, training load and every session lap by lap, as JSON to paste into a chat.
          It's fetched from Garmin now, so it takes about a minute. Nothing is changed.
        </p>
        <div className="ph-theme" role="radiogroup" aria-label="Days">
          {DAYS.map((d) => (
            <button key={d} role="radio" aria-checked={days === d} className={days === d ? "on" : ""} disabled={busy}
              onClick={() => (setDays(d), setText(null))}>{d} days</button>
          ))}
        </div>
        {!text && (
          <button className="btn primary" onClick={build} disabled={busy}>
            {busy ? `Fetching… ${Math.round((progress![0] / progress![1]) * 100)}%` : "Build export"}
          </button>
        )}
        {busy && <div className="ph-progress"><i style={{ width: `${(progress![0] / progress![1]) * 100}%` }} /></div>}
        {error && <div className="login-error" role="alert">Couldn't build the export: {error}</div>}
        {text && (
          <>
            <button className="btn primary" onClick={copy}>{copied ? "Copied ✓ · paste it into the chat" : "Copy for chat"}</button>
            <div className={`muted ${kb > 390 ? "warn" : ""}`} style={{ fontSize: 12.5 }}>
              {kb.toFixed(0)} KB{kb > 390 ? " · may be too long for one message; try fewer days" : ""}
            </div>
            <pre className="ph-coach-preview">{text.length > 2500 ? text.slice(0, 2500) + "\n…" : text}</pre>
          </>
        )}
        <button className="btn ghost" onClick={onClose}>Close</button>
      </div>
    </div>,
    document.body,
  );
}
