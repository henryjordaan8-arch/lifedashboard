import { useMemo, useState } from "react";
import { CATEGORY_LABEL, clock, duration, km, titleCase } from "../format";
import type { Activity, CalEvent, DayPlan, Meal, Sport } from "../types";
import { Icon } from "./icons";
import { macroLine } from "./MealsView";

type View = "list" | "blocks";
const VIEW_KEY = "ld.schedule.view";
const MIN_FREE = 30; // minutes: shorter gaps aren't worth showing as open

const MEAL_WORD: Record<string, RegExp> = {
  breakfast: /\b(breakfast|brekkie|brunch)\b/i, lunch: /\blunch\b/i, dinner: /\b(dinner|supper)\b/i, snack: /\bsnacks?\b/i,
};

export interface Item {
  key: string;
  start: number; // minutes since midnight
  end: number;
  title: string;
  color: string;
  icon?: Sport | "meals";
  sub: string;
  done: boolean;
  /** a long routine block (work) drawn behind the rest in the blocks view */
  background: boolean;
  details: [string, string][];
  notes: string | null;
}

const mins = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const len = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

/** Calendar notes arrive as HTML; keep readable text. */
function plain(html: string | null | undefined): string | null {
  if (!html) return null;
  const t = html
    .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t || null;
}

function workoutRows(a: { distance_m: number | null; duration_s: number | null } & Partial<Activity>): [string, string][] {
  const rows: [string, string][] = [];
  if (a.distance_m) rows.push(["Distance", km(a.distance_m)]);
  if (a.duration_s) rows.push(["Time", duration(a.duration_s)]);
  if (a.avg_hr) rows.push(["Avg HR", `${a.avg_hr} bpm`]);
  if (a.training_load != null) rows.push(["Load", String(Math.round(a.training_load))]);
  if (a.aerobic_te != null) rows.push(["Training effect", `${a.aerobic_te.toFixed(1)} aerobic · ${(a.anaerobic_te ?? 0).toFixed(1)} anaerobic`]);
  return rows;
}

function fromEvent(e: CalEvent): Item {
  const s = mins(e.start), en = e.end.slice(0, 10) > e.start.slice(0, 10) ? 24 * 60 : Math.max(mins(e.end), s + 5);
  const done = e.completed_by;
  const details: [string, string][] = [
    ["When", `${clock(e.start)}–${clock(e.end)} · ${len(en - s)}`],
    ["Type", e.sport ? `${CATEGORY_LABEL[e.category]} · ${titleCase(e.sport)}` : CATEGORY_LABEL[e.category]],
  ];
  if (e.location) details.push(["Where", e.location]);
  if (e.key_reason) details.push(["Key session", e.key_reason]);
  if (e.source === "routine") details.push(["From", "your daily routine"]);
  if (done) details.push(["Done", done.name], ...workoutRows(done));
  return {
    key: e.id, start: s, end: en, title: e.title,
    color: e.sport ? `var(--sport-${e.sport})` : `var(--cat-${e.category})`,
    icon: e.sport ?? undefined,
    sub: done
      ? `Done · ${[done.distance_m ? km(done.distance_m) : null, duration(done.duration_s)].filter(Boolean).join(" · ")}`
      : [`${clock(e.start)}–${clock(e.end)}`, e.location, e.key_reason ? "★ key session" : null].filter(Boolean).join(" · "),
    done: !!done,
    background: e.source === "routine" && e.category === "work" && en - s >= 180,
    details,
    notes: plain(e.description),
  };
}

function fromActivity(a: Activity): Item {
  const s = mins(a.start), en = s + Math.max(5, Math.round((a.duration_s ?? 0) / 60));
  return {
    key: `a${a.id}`, start: s, end: en, title: a.name, color: `var(--sport-${a.sport})`, icon: a.sport,
    sub: `Done · ${[a.distance_m ? km(a.distance_m) : null, duration(a.duration_s)].filter(Boolean).join(" · ")}`,
    done: true, background: false,
    details: [["When", `${clock(a.start)} · not in your calendar`], ...workoutRows(a)],
    notes: null,
  };
}

function fromMeal(m: Meal, nextStart: number | null): Item {
  const s = mins(m.start);
  const en = Math.min(s + 45, nextStart != null && nextStart > s ? nextStart : s + 45);
  const macros = macroLine(m);
  const details: [string, string][] = [["When", `${m.start.slice(11, 16)} · ${titleCase(m.slot)}`]];
  if (macros) details.push(["Macros", macros]);
  return {
    key: `m${m.id}`, start: s, end: en, title: m.name, color: "var(--cat-personal)", icon: "meals",
    sub: [titleCase(m.slot), macros].filter(Boolean).join(" · "), done: false, background: false, details, notes: m.notes,
  };
}

/** Gaps of at least MIN_FREE minutes between from and to that nothing covers. */
export function freeSlots(items: Item[], from: number, to: number): { start: number; end: number }[] {
  const busy = items.map((i) => [Math.max(from, i.start), Math.min(to, i.end)] as const).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const out: { start: number; end: number }[] = [];
  let t = from;
  for (const [a, b] of busy) {
    if (a - t >= MIN_FREE) out.push({ start: t, end: a });
    t = Math.max(t, b);
  }
  if (to - t >= MIN_FREE) out.push({ start: t, end: to });
  return out;
}

/** Side-by-side lanes for overlapping blocks. */
export function lanes(items: Item[]): Map<string, { lane: number; of: number }> {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = new Map<string, { lane: number; of: number }>();
  let group: Item[] = [], groupEnd = -1, ends: number[] = [];
  const flush = () => {
    const of = Math.max(1, ends.length);
    for (const it of group) out.set(it.key, { lane: out.get(it.key)!.lane, of });
    group = [];
    ends = [];
  };
  for (const it of sorted) {
    if (it.start >= groupEnd) flush();
    let lane = ends.findIndex((e) => e <= it.start);
    if (lane === -1) (lane = ends.length), ends.push(it.end);
    else ends[lane] = it.end;
    out.set(it.key, { lane, of: 1 });
    group.push(it);
    groupEnd = Math.max(groupEnd, it.end);
  }
  flush();
  return out;
}

/** The day's timed items (events, meals, workouts not in the calendar) and its all-day events. */
export function buildDay(plan: DayPlan | null, meals: Meal[]): { allDay: CalEvent[]; items: Item[] } {
  if (!plan) return { allDay: [], items: [] };
  const timedMeals = meals.filter((m) => !m.all_day);
  // A routine "Dinner" block gives way to the planned dinner from the calendar.
  const events = plan.events.filter(
    (e) => !e.all_day && !(e.category !== "training" && e.source === "routine" && timedMeals.some((m) => MEAL_WORD[m.slot].test(e.title))),
  );
  const starts = [...events.map((e) => mins(e.start)), ...timedMeals.map((m) => mins(m.start))].sort((a, b) => a - b);
  const items: Item[] = [
    ...events.map(fromEvent),
    ...plan.unplanned_activities.map(fromActivity),
    ...timedMeals.map((m) => fromMeal(m, starts.find((s) => s > mins(m.start)) ?? null)),
  ].sort((a, b) => a.start - b.start || b.end - a.end);
  return { allDay: plan.events.filter((e) => e.all_day), items };
}

export const windowMinutes = (plan: DayPlan | null) => ({
  from: plan?.window ? mins(`xxxxxxxxxxx${plan.window.start}`) : 5 * 60,
  to: plan?.window ? mins(`xxxxxxxxxxx${plan.window.end}`) : 21 * 60,
});

export function DaySchedule({
  plan, meals, day, today, configured, onAddCalendar,
}: { plan: DayPlan | null; meals: Meal[]; day: string; today: string; configured: boolean; onAddCalendar: () => void }) {
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "blocks" ? "blocks" : "list";
    } catch {
      return "list";
    }
  });
  const [open, setOpen] = useState<string | null>(null);
  const pick = (v: View) => {
    setView(v);
    setOpen(null);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* remembered for this session only */
    }
  };

  const label = day === today ? "Today's schedule" : new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" });
  const date = new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  const now = new Date();
  const nowMin = day === today ? now.getHours() * 60 + now.getMinutes() : day < today ? 24 * 60 : -1;
  const { from: winFrom, to: winTo } = windowMinutes(plan);

  const { allDay, items } = useMemo(() => buildDay(plan, meals), [plan, meals]);

  const free = useMemo(() => freeSlots(items, winFrom, winTo), [items, winFrom, winTo]);
  const freeTotal = free.reduce((t, f) => t + (f.end - Math.max(f.start, Math.min(f.end, nowMin))), 0);
  const selected = items.find((i) => i.key === open) ?? null;

  return (
    <section className="card ph-agenda">
      <div className="card-head">
        <div>
          <h2>{label}</h2>
          <span className="muted ph-agenda-date">
            {date}
            {plan && freeTotal >= MIN_FREE && <> · {len(freeTotal)} free{day === today ? " from now" : ""}</>}
          </span>
        </div>
        <div className="ph-seg" role="tablist" aria-label="Schedule view">
          <button role="tab" aria-selected={view === "list"} className={view === "list" ? "on" : ""} onClick={() => pick("list")}>List</button>
          <button role="tab" aria-selected={view === "blocks"} className={view === "blocks" ? "on" : ""} onClick={() => pick("blocks")}>Blocks</button>
        </div>
      </div>
      {!plan ? (
        <div className="empty">Loading…</div>
      ) : (
        <>
          {allDay.map((e) => (
            <div key={e.id} className="ph-allday" style={{ "--c": e.sport ? `var(--sport-${e.sport})` : `var(--cat-${e.category})` } as React.CSSProperties}>{e.title}</div>
          ))}
          {view === "list" ? (
            <ListView items={items} free={free} nowMin={nowMin} showNow={day === today} open={open} onToggle={(k) => setOpen(open === k ? null : k)} />
          ) : (
            <BlocksView items={items} free={free} from={winFrom} to={winTo} nowMin={nowMin} showNow={day === today} onPick={setOpen} />
          )}
          {!configured && (
            <button className="ph-link" onClick={onAddCalendar}>Connect Google Calendar to see your events here</button>
          )}
        </>
      )}
      {view === "blocks" && selected && (
        <div className="ph-sheet-back" onClick={() => setOpen(null)}>
          <div className="ph-sheet ph-detail-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={selected.title}>
            <div className="ph-detail-title" style={{ "--c": selected.color } as React.CSSProperties}>
              <span className="bar" />
              <span>{selected.title}</span>
            </div>
            <Details item={selected} />
            <button className="ghost" onClick={() => setOpen(null)}>Close</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Details({ item }: { item: Item }) {
  return (
    <div className="ph-details">
      <dl>
        {item.details.map(([k, v], i) => (
          <div key={i}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      {item.notes && <p className="ph-notes">{item.notes}</p>}
    </div>
  );
}

function ListView({
  items, free, nowMin, showNow, open, onToggle,
}: {
  items: Item[]; free: { start: number; end: number }[]; nowMin: number; showNow: boolean; open: string | null; onToggle: (k: string) => void;
}) {
  type Row = { at: number; key: string; node: React.ReactNode };
  const rows: Row[] = [
    ...items.map((it) => ({
      at: it.start, key: it.key,
      node: (
        <div className={`ph-ev-wrap ${open === it.key ? "open" : ""}`}>
          <button className={`ph-ev ${it.done ? "done" : ""} ${!it.done && it.end <= nowMin ? "past" : ""} ${it.background ? "routine-work" : ""}`}
            style={{ "--c": it.color } as React.CSSProperties} onClick={() => onToggle(it.key)} aria-expanded={open === it.key}>
            <span className="t">{hm(it.start)}</span>
            <span className="bar" />
            <span className="body">
              <span className="title">{it.icon && <Icon name={it.icon} size={15} />}{it.title}</span>
              <span className="sub">{it.sub}</span>
            </span>
            {it.done ? <span className="tick"><Icon name="check" size={13} /></span> : <Icon name="chevron" size={16} className="ph-ev-chev" />}
          </button>
          {open === it.key && <Details item={it} />}
        </div>
      ),
    })),
    ...free.map((f) => ({
      at: f.start + 0.5, key: `free${f.start}`,
      node: (
        <div className={`ph-free ${f.end <= nowMin ? "past" : ""}`}>
          <span className="t">{hm(f.start)}</span>
          <span className="lbl">Free · {len(f.end - f.start)} <span className="muted">until {hm(f.end)}</span></span>
        </div>
      ),
    })),
  ].sort((a, b) => a.at - b.at);
  const nowAt = showNow ? rows.findIndex((r) => r.at > nowMin) : -1;
  const nowLabel = hm(Math.max(0, nowMin));
  if (!rows.length) return <div className="empty">Nothing scheduled.</div>;
  return (
    <div className="ph-evs">
      {rows.map((r, i) => (
        <div key={r.key}>
          {i === nowAt && <div className="ph-now"><span>{nowLabel}</span></div>}
          {r.node}
        </div>
      ))}
      {showNow && nowAt === -1 && <div className="ph-now"><span>{nowLabel}</span></div>}
    </div>
  );
}

const PX_PER_MIN = 1.1;

function BlocksView({
  items, free, from, to, nowMin, showNow, onPick,
}: {
  items: Item[]; free: { start: number; end: number }[]; from: number; to: number; nowMin: number; showNow: boolean; onPick: (k: string) => void;
}) {
  const start = Math.min(from, ...items.map((i) => i.start));
  const end = Math.max(to, ...items.map((i) => i.end));
  const y = (m: number) => (m - start) * PX_PER_MIN;
  const fg = items.filter((i) => !i.background);
  const lane = lanes(fg);
  const hours: number[] = [];
  for (let h = Math.ceil(start / 60); h * 60 <= end; h++) hours.push(h);
  return (
    <div className="ph-blocks" style={{ height: y(end) + 8 }}>
      {hours.map((h) => (
        <div key={h} className="ph-hour" style={{ top: y(h * 60) }}><span>{String(h).padStart(2, "0")}</span></div>
      ))}
      {items.filter((i) => i.background).map((it) => (
        <button key={it.key} className="ph-bg-block" style={{ top: y(it.start), height: y(it.end) - y(it.start), "--c": it.color } as React.CSSProperties}
          onClick={() => onPick(it.key)}>
          <span>{it.title} · {hm(it.start)}–{hm(it.end)}</span>
        </button>
      ))}
      {free.map((f) => (
        <div key={f.start} className={`ph-free-block ${f.end <= nowMin ? "past" : ""}`} style={{ top: y(f.start) + 2, height: y(f.end) - y(f.start) - 4 }}>
          <span>Free · {len(f.end - f.start)}</span>
        </div>
      ))}
      {fg.map((it) => {
        const { lane: l, of } = lane.get(it.key)!;
        const h = Math.max(22, y(it.end) - y(it.start) - 2);
        return (
          <button key={it.key} className={`ph-block ${it.done ? "done" : ""} ${!it.done && it.end <= nowMin ? "past" : ""} ${h < 40 ? "short" : ""}`}
            style={{ top: y(it.start) + 1, height: h, left: `calc(var(--blk-left) + (100% - var(--blk-left)) * ${l / of})`,
              width: `calc((100% - var(--blk-left)) / ${of} - 3px)`, "--c": it.color } as React.CSSProperties}
            onClick={() => onPick(it.key)}>
            <span className="title">{it.icon && <Icon name={it.icon} size={13} />}{it.title}</span>
            {h >= 40 && <span className="sub">{hm(it.start)}–{hm(it.end)}</span>}
            {it.done && <span className="tick"><Icon name="check" size={11} /></span>}
          </button>
        );
      })}
      {showNow && nowMin >= start && nowMin <= end && <div className="ph-blocks-now" style={{ top: y(nowMin) }} />}
    </div>
  );
}
