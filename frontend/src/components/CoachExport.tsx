import { useEffect, useState } from "react";
import { isoDay } from "../format";
import { ChartModal } from "./ChartModal";

const DAYS = [14, 28, 56] as const;

/**
 * "Export for coach": the last 14 / 28 / 56 days as one JSON block (backend coach_export.py),
 * copied wrapped in a ```json fence, ready to paste into a chat. Read-only: it never syncs.
 */
export function CoachExport({ syncedUntil, onClose }: { syncedUntil: string | null | undefined; onClose: () => void }) {
  const [days, setDays] = useState<(typeof DAYS)[number]>(28);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const stale = !syncedUntil || syncedUntil < isoDay(new Date());

  useEffect(() => {
    let live = true;
    setText(null);
    setError(null);
    setCopied(false);
    fetch(`/api/export/coach?days=${days}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((t) => live && setText(t))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [days]);

  const fenced = text ? "```json\n" + text + "\n```" : "";
  const kb = text ? new Blob([fenced]).size / 1024 : 0;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fenced);
    } catch {
      // older browsers / plain http: copy through a hidden text box
      const ta = document.createElement("textarea");
      ta.value = fenced;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([text ?? ""], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `lifedashboard-coach-${days}d-${isoDay(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ChartModal
      title="Export for coach"
      subtitle="Sleep, HRV, readiness, training load and every session lap by lap, as JSON for a chat"
      onClose={onClose}
      footer="Read-only: nothing is synced or changed · Esc to close"
    >
      <div className="coach-export">
        <div className="coach-row">
          <div className="seg" role="tablist" aria-label="Days">
            {DAYS.map((d) => (
              <button key={d} className={days === d ? "on" : ""} onClick={() => setDays(d)}>{d} days</button>
            ))}
          </div>
          <span className={`muted coach-sync ${stale ? "warn" : ""}`}>
            Activities synced until {syncedUntil ?? "—"}
            {stale && " · sync first for complete data"}
          </span>
        </div>
        {error ? (
          <div className="empty">Couldn't build the export: {error}</div>
        ) : !text ? (
          <div className="empty">Building…</div>
        ) : (
          <>
            <div className="coach-row">
              <button className="btn primary" onClick={copy}>{copied ? "Copied ✓" : "Copy for chat"}</button>
              <button className="btn" onClick={download}>Download .json</button>
              <span className={`muted ${kb > 390 ? "warn" : ""}`}>
                {kb.toFixed(0)} KB{kb > 390 ? " · may be too long to paste; attach the .json instead" : ""}
              </span>
            </div>
            <pre className="coach-preview">{text.length > 4000 ? text.slice(0, 4000) + "\n…" : text}</pre>
          </>
        )}
      </div>
    </ChartModal>
  );
}
