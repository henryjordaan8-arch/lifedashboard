import { useCallback, useEffect, useState } from "react";
import { api, APP } from "../api";
import { parseDay } from "../format";
import type { GarminWorkoutPanel, GarminWorkoutRow } from "../types";

const STATUS: Record<GarminWorkoutRow["status"], string> = {
  new: "New", sent: "Sent", changed: "Changed", removed: "Removed", error: "Error", past: "Past, not sent",
};
const ACTION: Record<NonNullable<GarminWorkoutRow["action"]>, string> = {
  send: "Send", update: "Update on Garmin", delete: "Delete from Garmin", retry: "Retry",
};
const SPORT: Record<string, string> = { run: "Run", bike: "Bike", swim: "Swim" };

const day = (iso: string) => parseDay(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/**
 * Garmin workouts panel (docs/garmin-workouts.md): structured workouts the coach put in the AI
 * calendar. Listing them never touches Garmin; only the buttons here send, update or delete,
 * and deletes ask first.
 */
export function GarminWorkoutsCard({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<GarminWorkoutPanel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    api.garminWorkouts().then((d) => (setData(d), setError(null))).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load, refreshKey]);

  const run = async (row: GarminWorkoutRow) => {
    if (!row.action) return;
    if (row.action === "delete" && !window.confirm(`Delete "${row.name}" from Garmin Connect? It also comes off your Garmin calendar.`)) return;
    setBusy(row.event_id);
    setMessage(null);
    try {
      const res = row.action === "delete" ? await api.deleteWorkout(row.event_id) : await api.workoutAction(row.event_id, row.action);
      setMessage({ id: row.event_id, ok: res.ok, text: res.message });
    } catch (e) {
      setMessage({ id: row.event_id, ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      load();
    }
  };

  const newRows = data?.rows.filter((r) => r.action === "send") ?? [];
  const sendAll = async () => {
    if (!window.confirm(`Send ${newRows.length} new workout${newRows.length === 1 ? "" : "s"} to Garmin Connect?`)) return;
    setBusy("all");
    setMessage(null);
    try {
      const res = await api.sendNewWorkouts();
      setMessage({ id: "all", ok: res.ok, text: res.message });
    } catch (e) {
      setMessage({ id: "all", ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      load();
    }
  };

  return (
    <section className="card gw-card">
      <div className="card-head">
        <div>
          <h2>Garmin workouts</h2>
          {data?.configured && <div className="sub">Coach calendar · checked {data.calendar_synced_at.slice(11, 16)}</div>}
        </div>
        {newRows.length > 0 && (
          <button className="btn gw-all" onClick={sendAll} disabled={busy != null}>
            {busy === "all" ? "Sending…" : `Send all new (${newRows.length})`}
          </button>
        )}
      </div>
      {message?.id === "all" && <div className={`gw-msg ${message.ok ? "ok" : "bad"}`}>{message.text}</div>}
      {error ? (
        <div className="empty">Couldn't load: {error}</div>
      ) : !data ? (
        <div className="empty">Loading…</div>
      ) : !data.configured ? (
        <div className="gw-setup muted">
          {APP ? (
            <>Add the AI coach's calendar under <b>⋯ → Google Calendar</b>, starting its line with <code>coach:</code>. Workouts in its events (between <code>[garmin]</code> and <code>[/garmin]</code>) then show here, ready to send to your watch.</>
          ) : (
            <>Put the AI coach's calendar address in <code>GCAL_COACH_ICS_URLS</code> in <code>backend/.env</code>. Workouts in its events (between <code>[garmin]</code> and <code>[/garmin]</code>) then show here, ready to send to your watch.</>
          )}
        </div>
      ) : !data.rows.length ? (
        <div className="empty">No workouts in the coach calendar for the next 14 days.</div>
      ) : (
        <div className="gw-rows">
          {data.rows.map((r) => (
            <div key={r.event_id} className={`gw-row ${open === r.event_id ? "open" : ""}`}>
              <div className="gw-line">
                <button className="gw-main" onClick={() => setOpen(open === r.event_id ? null : r.event_id)} aria-expanded={open === r.event_id}>
                  <span className="gw-date">{day(r.date)}</span>
                  <span className="gw-name">{r.sport && <span className="gw-sport">{SPORT[r.sport]}</span>}{r.name}</span>
                  <span className={`gw-status s-${r.status}`}>{STATUS[r.status]}</span>
                </button>
                {r.action && (
                  <button className={`btn gw-act ${r.action === "delete" ? "danger" : r.action === "send" ? "primary" : ""}`}
                    onClick={() => run(r)} disabled={busy != null}>
                    {busy === r.event_id ? "…" : ACTION[r.action]}
                  </button>
                )}
              </div>
              {message?.id === r.event_id && <div className={`gw-msg ${message.ok ? "ok" : "bad"}`}>{message.text}</div>}
              {r.error && r.status !== "sent" && <div className="gw-msg bad">{r.error}</div>}
              {open === r.event_id && (
                <div className="gw-preview">
                  <div><b>{day(r.date)}</b> · {r.sport ? SPORT[r.sport] : "—"} · {r.name}</div>
                  {r.preview && <div className="gw-steps">{r.preview}</div>}
                  {r.title && r.title !== r.name && <div className="muted">Calendar event: {r.title}</div>}
                  {r.garmin_workout_id && <div className="muted">On Garmin as workout {r.garmin_workout_id}</div>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
