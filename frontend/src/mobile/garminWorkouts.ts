/**
 * Calendar to Garmin workouts on the phone (spec: docs/garmin-workouts.md). A port of
 * backend/app/garmin_workouts.py; keep the parsing, preview text and Garmin conversion in step.
 *
 * Safety: refresh() only reads the coach calendar and updates the local list. Only act() and
 * sendNew(), which run from the panel's buttons, write to Garmin, and only to workouts this app
 * created (tracked by the stored Garmin workout id, named "Coach: ...").
 */
import { GarminHttpError, garminSend, SignInNeeded } from "./garmin";

type Raw = Record<string, any>;
export interface Step { type: string; time_s?: number; distance_m?: number; lap_button?: true; pace?: [number, number];
  hr?: [number, number]; power?: [number, number]; cadence?: [number, number]; notes?: string }
export interface Repeat { repeat: number; steps: Step[] }
export interface Workout { name: string; sport: "run" | "bike" | "swim"; steps: (Step | Repeat)[] }

const NAME_PREFIX = "Coach: ";
export const WINDOW_DAYS = 14;
export const PAST_DAYS = 7;
const SPORTS: Record<string, [number, string]> = { run: [1, "running"], bike: [2, "cycling"], swim: [4, "swimming"] };
const STEP_TYPES: Record<string, [number, string]> = {
  warmup: [1, "warmup"], cooldown: [2, "cooldown"], interval: [3, "interval"], recovery: [4, "recovery"], rest: [5, "rest"],
};
const LABEL: Record<string, string> = { warmup: "Warm-up", cooldown: "Cool-down", interval: "", recovery: "Recovery", rest: "Rest" };
const TARGETS = ["pace", "hr", "power", "cadence"] as const;

export class BlockError extends Error {}

// ------------------------------------------------------------------ parsing

export function plainText(description: string | null | undefined): string {
  const el = document.createElement("textarea");
  el.innerHTML = (description ?? "").replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n").replace(/<[^>]+>/g, "");
  return el.value.replace(/\u00a0/g, " "); // decodes &quot; &amp; and the rest
}

export function extractBlock(description: string | null | undefined): string | null {
  const m = plainText(description).match(/\[garmin\]([\s\S]*?)\[\/garmin\]/i);
  return m ? m[1].trim() : null;
}

function mmss(v: unknown, where: string): number {
  if (typeof v !== "string" || !/^\d{1,2}:[0-5]\d$/.test(v.trim())) throw new BlockError(`${where}: pace must be "m:ss" text, like "4:25"`);
  const [m, s] = v.trim().split(":").map(Number);
  const secs = m * 60 + s;
  if (secs <= 0) throw new BlockError(`${where}: pace must be more than 0:00`);
  return secs;
}

function positive(v: unknown, where: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new BlockError(`${where} must be a number above 0`);
  return Number.isInteger(v) ? v : Math.round(v * 10) / 10;
}

function pair(v: unknown, where: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) throw new BlockError(`${where} must be [low, high]`);
  const [a, b] = v.map((x) => positive(x, where));
  return [Math.min(a, b), Math.max(a, b)];
}

function step(raw: unknown, sport: string, where: string): Step {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BlockError(`${where} must be an object`);
  const r = raw as Raw;
  if (!(r.type in STEP_TYPES)) throw new BlockError(`${where}: type must be one of ${Object.keys(STEP_TYPES).join(", ")}`);
  const out: Step = { type: r.type };
  const ends = (["time_s", "distance_m", "lap_button"] as const).filter((k) => r[k] != null && r[k] !== false);
  if (ends.length !== 1) throw new BlockError(`${where}: give exactly one of time_s, distance_m or lap_button`);
  if (ends[0] === "lap_button") {
    if (r.lap_button !== true) throw new BlockError(`${where}: lap_button must be true`);
    out.lap_button = true;
  } else out[ends[0]] = positive(r[ends[0]], `${where} ${ends[0]}`);
  const targets = TARGETS.filter((k) => r[k] != null);
  if (targets.length > 1) throw new BlockError(`${where}: one target at most (pace, hr, power or cadence)`);
  if (targets[0] === "pace") {
    if (sport === "bike") throw new BlockError(`${where}: bike steps take power, hr or cadence, not pace`);
    if (!Array.isArray(r.pace) || r.pace.length !== 2) throw new BlockError(`${where}: pace must be ["slow m:ss", "fast m:ss"]`);
    const [a, b] = r.pace.map((x: unknown) => mmss(x, where));
    out.pace = [Math.max(a, b), Math.min(a, b)]; // seconds per km (or 100 m): slow, fast
  } else if (targets[0]) out[targets[0]] = pair(r[targets[0]], `${where} ${targets[0]}`);
  if (r.notes != null) {
    if (typeof r.notes !== "string") throw new BlockError(`${where}: notes must be text`);
    if (r.notes.length > 50) throw new BlockError(`${where}: notes can be 50 characters at most`);
    if (r.notes.trim()) out.notes = r.notes.trim();
  }
  const unknown = Object.keys(r).filter((k) => !["type", "time_s", "distance_m", "lap_button", "notes", ...TARGETS].includes(k)).sort();
  if (unknown.length) throw new BlockError(`${where}: unknown field ${unknown[0]}`);
  return out;
}

/** The block's JSON, validated and normalised (so whitespace or key order never changes its hash). */
export function parseBlock(text: string): Workout {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new BlockError(`not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BlockError("the block must be one JSON object");
  const r = raw as Raw;
  if (typeof r.name !== "string" || !r.name.trim()) throw new BlockError("name is missing");
  if (!(r.sport in SPORTS)) throw new BlockError("sport must be run, bike or swim");
  if (!Array.isArray(r.steps) || !r.steps.length) throw new BlockError("steps is missing or empty");
  const steps = r.steps.map((s: unknown, i: number) => {
    const where = `step ${i + 1}`;
    if (s && typeof s === "object" && "repeat" in (s as Raw)) {
      const g = s as Raw;
      if (!Number.isInteger(g.repeat) || g.repeat < 1) throw new BlockError(`${where}: repeat must be a whole number of 1 or more`);
      if (!Array.isArray(g.steps) || !g.steps.length) throw new BlockError(`${where}: a repeat needs steps`);
      if (g.steps.some((x: unknown) => x && typeof x === "object" && "repeat" in (x as Raw))) throw new BlockError(`${where}: repeats can't be nested`);
      return { repeat: g.repeat, steps: g.steps.map((x: unknown, j: number) => step(x, r.sport, `${where}.${j + 1}`)) };
    }
    return step(s, r.sport, where);
  });
  return { name: r.name.trim(), sport: r.sport, steps };
}

function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Raw)[k])]));
  return v;
}

export async function blockHash(w: Workout): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(sorted(w)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------------ preview text

const clock = (secs: number) => {
  const s = Math.round(secs);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const distance = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`);

function stepText(s: Step, sport: string): string {
  const end = s.time_s != null ? clock(s.time_s) : s.distance_m != null ? distance(s.distance_m) : "until lap";
  let target = "";
  if (s.pace) target = ` at ${clock(s.pace[1])}–${clock(s.pace[0])}/${sport === "swim" ? "100m" : "km"}`;
  else if (s.hr) target = ` at ${s.hr[0]}–${s.hr[1]} bpm`;
  else if (s.power) target = ` at ${s.power[0]}–${s.power[1]} W`;
  else if (s.cadence) target = ` at ${s.cadence[0]}–${s.cadence[1]} ${sport === "bike" ? "rpm" : "spm"}`;
  const label = LABEL[s.type];
  return (label ? `${label} ${end}${target}` : `${end}${target}`) + (s.notes ? ` (${s.notes})` : "");
}

export function preview(w: Workout): string {
  return w.steps.map((s) => ("repeat" in s ? `${s.repeat} × [${s.steps.map((x) => stepText(x, w.sport)).join(" · ")}]` : stepText(s, w.sport))).join(" · ");
}

// ------------------------------------------------------------------ Garmin's workout format

function garminStep(s: Step, sport: string, order: number, child: number | null): Raw {
  const [typeId, typeKey] = STEP_TYPES[s.type];
  const [end, value]: [Raw, number | null] = s.time_s != null ? [{ conditionTypeId: 2, conditionTypeKey: "time" }, s.time_s]
    : s.distance_m != null ? [{ conditionTypeId: 3, conditionTypeKey: "distance" }, s.distance_m]
    : [{ conditionTypeId: 1, conditionTypeKey: "lap.button" }, null];
  const out: Raw = {
    type: "ExecutableStepDTO",
    stepOrder: order,
    stepType: { stepTypeId: typeId, stepTypeKey: typeKey },
    endCondition: end,
    endConditionValue: value,
    targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target" },
  };
  if (child != null) out.childStepId = child;
  if (s.pace) {
    const per = sport === "swim" ? 100 : 1000;
    out.targetType = { workoutTargetTypeId: 6, workoutTargetTypeKey: "pace.zone" };
    out.targetValueOne = Math.round((per / s.pace[0]) * 1000) / 1000; // slower speed first (m/s)
    out.targetValueTwo = Math.round((per / s.pace[1]) * 1000) / 1000;
  }
  for (const [k, id, key] of [["hr", 4, "heart.rate.zone"], ["power", 2, "power.zone"], ["cadence", 3, "cadence"]] as const) {
    const v = s[k];
    if (v) Object.assign(out, { targetType: { workoutTargetTypeId: id, workoutTargetTypeKey: key }, targetValueOne: v[0], targetValueTwo: v[1] });
  }
  if (s.notes) out.description = s.notes;
  return out;
}

export function toGarmin(w: Workout): Raw {
  const [sid, skey] = SPORTS[w.sport];
  const sport = { sportTypeId: sid, sportTypeKey: skey };
  const steps: Raw[] = [];
  let order = 0, child = 0, total = 0;
  for (const s of w.steps) {
    if ("repeat" in s) {
      order++;
      child++;
      const group: Raw = {
        type: "RepeatGroupDTO", stepOrder: order, stepType: { stepTypeId: 6, stepTypeKey: "repeat" }, childStepId: child,
        numberOfIterations: s.repeat, endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations" },
        endConditionValue: s.repeat, smartRepeat: false, workoutSteps: [],
      };
      for (const x of s.steps) {
        order++;
        group.workoutSteps.push(garminStep(x, w.sport, order, child));
        total += s.repeat * (x.time_s ?? 0);
      }
      steps.push(group);
    } else {
      order++;
      steps.push(garminStep(s, w.sport, order, null));
      total += s.time_s ?? 0;
    }
  }
  const out: Raw = {
    workoutName: NAME_PREFIX + w.name,
    description: "From the coach calendar (Lifedashboard)",
    sportType: sport,
    workoutSegments: [{ segmentOrder: 1, sportType: sport, workoutSteps: steps }],
  };
  if (total) out.estimatedDurationInSecs = Math.floor(total);
  return out;
}

// ------------------------------------------------------------------ the local table (on the phone)

interface Row {
  event_id: string; event_date: string; title: string | null; block: Workout | null; block_hash: string | null;
  sent_hash: string | null; sent_date: string | null; garmin_workout_id: string | null;
  status: "new" | "sent" | "changed" | "removed" | "error"; last_error: string | null; present: boolean;
  sent_at: string | null; updated_at: string | null;
}
const TABLE = "ld.garmin.workouts";
const LOG = "ld.garmin.workouts.log";

function load(): Record<string, Row> {
  try {
    return JSON.parse(localStorage.getItem(TABLE) ?? "{}");
  } catch {
    return {};
  }
}
function save(rows: Record<string, Row>) {
  localStorage.setItem(TABLE, JSON.stringify(rows));
}
function put(row: Row) {
  const rows = load();
  rows[row.event_id] = { ...row, updated_at: new Date().toISOString() };
  save(rows);
}
function drop(id: string) {
  const rows = load();
  delete rows[id];
  save(rows);
}
function log(action: string, eventId: string | null, workoutId: unknown, result: string) {
  let entries: Raw[] = [];
  try {
    entries = JSON.parse(localStorage.getItem(LOG) ?? "[]");
  } catch {
    entries = [];
  }
  entries.push({ at: new Date().toISOString(), action, event_id: eventId, garmin_workout_id: workoutId == null ? null : String(workoutId), result: result.slice(0, 300) });
  localStorage.setItem(LOG, JSON.stringify(entries.slice(-200)));
}

// ------------------------------------------------------------------ refresh (never calls Garmin)

export interface CoachEvent { uid: string; title: string; start: string; description: string; status: string | null }

export async function refresh(events: CoachEvent[], today: string): Promise<void> {
  const seen = new Set<string>();
  for (const ev of events) {
    const text = extractBlock(ev.description);
    if (text == null || ev.status === "CANCELLED") continue; // events without a block are ignored
    seen.add(ev.uid);
    const eventDate = ev.start.slice(0, 10);
    const old = load()[ev.uid];
    const row: Row = old ?? { event_id: ev.uid, event_date: eventDate, title: ev.title, block: null, block_hash: null, sent_hash: null,
      sent_date: null, garmin_workout_id: null, status: "new", last_error: null, present: true, sent_at: null, updated_at: null };
    Object.assign(row, { event_date: eventDate, title: ev.title, present: true });
    let w: Workout;
    try {
      w = parseBlock(text);
    } catch (e) {
      put({ ...row, block: null, block_hash: null, status: "error", last_error: e instanceof Error ? e.message : String(e) });
      continue;
    }
    const h = await blockHash(w);
    const garminError = row.status === "error" && (row.last_error ?? "").startsWith("Garmin");
    row.block = w;
    row.block_hash = h;
    row.status = row.garmin_workout_id ? (row.sent_hash === h && row.sent_date === eventDate ? "sent" : "changed") : "new";
    if (garminError && row.status !== "sent") row.status = "error";
    else row.last_error = null;
    put(row);
  }
  const lo = addDays(today, -PAST_DAYS), hi = addDays(today, WINDOW_DAYS);
  for (const row of Object.values(load())) {
    if (seen.has(row.event_id) || row.event_date < lo || row.event_date > hi) continue;
    if (row.garmin_workout_id) {
      if (row.status !== "removed") put({ ...row, status: "removed", present: false });
    } else drop(row.event_id);
  }
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function panel(today: string) {
  return Object.values(load()).sort((a, b) => a.event_date.localeCompare(b.event_date) || a.event_id.localeCompare(b.event_id)).map((row) => {
    let status: string = row.status;
    let action: string | null = null;
    const past = row.event_date < today;
    if (past && ["new", "changed", "error"].includes(status) && !row.garmin_workout_id) status = "past";
    else if (status === "new") action = "send";
    else if (status === "changed") action = "update";
    else if (status === "removed") action = "delete";
    else if (status === "error" && (row.last_error ?? "").startsWith("Garmin") && !past) action = "retry";
    if (past && status === "sent") action = null;
    return {
      event_id: row.event_id, date: row.event_date, title: row.title, name: row.block?.name ?? row.title, sport: row.block?.sport ?? null,
      status, action, preview: row.block ? preview(row.block) : null, error: row.last_error, garmin_workout_id: row.garmin_workout_id, sent_at: row.sent_at,
    };
  });
}

// ------------------------------------------------------------------ Garmin writes (buttons only)

function garminError(row: Row, action: string, e: unknown): string {
  const msg = e instanceof SignInNeeded ? "Garmin login needed"
    : e instanceof GarminHttpError ? `Garmin ${action} failed (HTTP ${e.status})`
    : `Garmin ${action} failed (${e instanceof Error ? e.message : String(e)})`;
  put({ ...(load()[row.event_id] ?? row), status: "error", last_error: msg });
  log(action, row.event_id, row.garmin_workout_id, `error: ${msg}`);
  return msg;
}

async function createAndSchedule(row: Row, action: string): Promise<Row> {
  const created = await garminSend<Raw>("POST", "/workout-service/workout", toGarmin(row.block!));
  const id = created?.workoutId;
  if (!id) throw new Error("Garmin didn't return a workout id");
  log(`${action}:create`, row.event_id, id, "ok");
  row = { ...row, garmin_workout_id: String(id) };
  put(row); // remember the id first, so a failed schedule never leaves an orphan behind
  await garminSend("POST", `/workout-service/schedule/${id}`, { date: row.event_date });
  log(`${action}:schedule`, row.event_id, id, `ok ${row.event_date}`);
  row = { ...row, status: "sent", sent_hash: row.block_hash, sent_date: row.event_date, sent_at: new Date().toISOString(), last_error: null };
  put(row);
  return row;
}

async function deleteRemote(row: Row, action: string) {
  if (!row.garmin_workout_id) return;
  try {
    await garminSend("DELETE", `/workout-service/workout/${row.garmin_workout_id}`);
    log(`${action}:delete`, row.event_id, row.garmin_workout_id, "ok");
  } catch (e) {
    if (!(e instanceof GarminHttpError && e.status === 404)) throw e;
    log(`${action}:delete`, row.event_id, row.garmin_workout_id, "already gone (404)");
  }
}

export async function act(eventId: string, action: string, confirm = false): Promise<{ ok: boolean; message: string }> {
  let row = load()[eventId];
  if (!row) return { ok: false, message: "No such workout" };
  if (action === "retry") action = !row.present ? "delete" : row.garmin_workout_id ? "update" : "send";
  if ((action === "send" || action === "update") && !row.block) return { ok: false, message: row.last_error ?? "The block doesn't parse" };
  if (action === "delete" && !confirm) return { ok: false, message: "Deleting needs confirm: true" };
  try {
    if (action === "send") {
      if (row.garmin_workout_id) return { ok: false, message: "Already on Garmin: use Update" };
      row = await createAndSchedule(row, "send");
    } else if (action === "update") {
      await deleteRemote(row, "update");
      row = { ...row, garmin_workout_id: null };
      put(row);
      row = await createAndSchedule(row, "update");
    } else if (action === "delete") {
      await deleteRemote(row, "delete");
      drop(eventId);
      return { ok: true, message: "Deleted from Garmin" };
    } else return { ok: false, message: `Unknown action ${action}` };
  } catch (e) {
    return { ok: false, message: garminError(row, action, e) };
  }
  const d = new Date(`${row.event_date}T12:00:00`);
  return { ok: true, message: `Scheduled for ${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}` };
}

export async function sendNew(today: string) {
  let sent = 0;
  for (const r of panel(today)) {
    if (r.action !== "send") continue;
    const res = await act(r.event_id, "send");
    if (!res.ok) return { ok: false, sent, message: `Sent ${sent}; stopped at ${r.name}: ${res.message}` };
    sent++;
  }
  return { ok: true, sent, message: `Sent ${sent} workout${sent === 1 ? "" : "s"}` };
}
