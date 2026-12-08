import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { WeeklyChecklist } from "../components/WeeklyChecklist";
import { addDays, clock, duration, isoDay, km, oneWord, parseDay, SPORT_LABEL, titleCase } from "../format";
import type { Activity, CalEvent, DayPlan, Meal, Readiness, SleepNight, Sport, Week } from "../types";
import type { FitnessSection } from "./FitnessView";
import { Icon } from "./icons";
import { macroLine, sortMeals, totals } from "./MealsView";
import type { Upcoming } from "./PhoneApp";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function mondayOf(d: Date): Date {
  return addDays(d, -((d.getDay() + 6) % 7));
}

type Chip = { key: string; label: string; color: string; kind?: Sport | "study"; done?: boolean; time?: string };

/** What a day block shows: calendar events, with workouts you did ticked off. */
function chipsFor(day: string, events: CalEvent[], acts: Activity[]): Chip[] {
  const dayActs = acts.filter((a) => a.date === day);
  const used = new Set<number>();
  const chips: Chip[] = events
    .filter((e) => e.start.slice(0, 10) <= day && (e.all_day ? e.end.slice(0, 10) > day : e.start.slice(0, 10) === day))
    .map((e) => {
      const kind: Sport | "study" | null = e.sport ?? (e.category === "study" ? "study" : null);
      const match = e.sport ? dayActs.find((a) => a.sport === e.sport && !used.has(a.id)) : undefined;
      if (match) used.add(match.id);
      return {
        key: e.id,
        label: kind ? oneWord(e.title, kind) : e.title,
        color: e.sport ? `var(--sport-${e.sport})` : `var(--cat-${e.category})`,
        kind: kind ?? undefined,
        done: !!match,
        time: e.all_day ? "" : clock(e.start),
      };
    })
    .sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  for (const a of dayActs) {
    if (used.has(a.id)) continue;
    chips.push({ key: `a${a.id}`, label: SPORT_LABEL[a.sport], color: `var(--sport-${a.sport})`, kind: a.sport, done: true, time: clock(a.start) });
  }
  return chips;
}

export function HomeView({
  nights, readiness, upcoming, refreshKey, onOpen, onAddCalendar, onMeals,
}: {
  nights: SleepNight[];
  readiness: Readiness | null;
  upcoming: Upcoming;
  refreshKey: number;
  onOpen: (section: FitnessSection) => void;
  onAddCalendar: () => void;
  onMeals: () => void;
}) {
  const today = isoDay(new Date());
  const [weekStart, setWeekStart] = useState(() => isoDay(mondayOf(new Date())));
  const [day, setDay] = useState(today);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [acts, setActs] = useState<Activity[]>([]);
  const [plan, setPlan] = useState<DayPlan | null>(null);
  const [week, setWeek] = useState<Week | null>(null);
  const [meals, setMeals] = useState<Meal[] | null>(null);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => isoDay(addDays(parseDay(weekStart), i))), [weekStart]);
  const weekEnd = days[6];

  useEffect(() => {
    let live = true;
    api.events(weekStart, weekEnd).then((e) => live && setEvents(e)).catch(() => live && setEvents([]));
    api.activities(weekStart, weekEnd).then((a) => live && setActs(a)).catch(() => live && setActs([]));
    return () => {
      live = false;
    };
  }, [weekStart, weekEnd, refreshKey]);

  useEffect(() => {
    let live = true;
    setPlan(null);
    api.day(day).then((p) => live && setPlan(p)).catch(() => live && setPlan(null));
    return () => {
      live = false;
    };
  }, [day, refreshKey]);

  useEffect(() => {
    let live = true;
    api.meals(day, day).then((r) => live && setMeals(r.configured ? sortMeals(r.meals) : null)).catch(() => live && setMeals(null));
    return () => {
      live = false;
    };
  }, [day, refreshKey]);

  useEffect(() => {
    api.week(today).then(setWeek).catch(() => setWeek(null));
  }, [today, refreshKey]);

  const tick = useCallback(
    (goalId: string, done: boolean) => {
      if (week) api.tick(week.week_start, goalId, done).then(setWeek);
    },
    [week],
  );

  const shiftWeek = (n: number) => {
    const ws = isoDay(addDays(parseDay(weekStart), 7 * n));
    setWeekStart(ws);
    setDay(ws <= today && today <= isoDay(addDays(parseDay(ws), 6)) ? today : ws);
  };

  const lastNight = nights.length ? nights[nights.length - 1] : null;
  const sleptToday = lastNight && lastNight.date === today ? lastNight : null;
  const score = readiness?.score ?? null;
  const latest = readiness?.recent.last[0] ?? null;
  const rangeLabel = `${parseDay(weekStart).toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${parseDay(weekEnd).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;

  return (
    <div className="ph-stack">
      <section className="card ph-summary">
        <button className={`ph-sum-top band-${score?.band ?? "none"}`} onClick={() => onOpen("readiness")}>
          <Ring value={score?.value ?? null} />
          <span className="ph-sum-text">
            <span className="lbl">Readiness</span>
            <span className="head">{score?.label ?? "No score yet"}</span>
            {readiness?.alerts[0] && <span className="alert">{readiness.alerts[0].title}</span>}
          </span>
          <Icon name="chevron" size={18} className="ph-chev" />
        </button>
        <button className="ph-sum-stats" onClick={() => onOpen("sleep")}>
          <Stat label="Sleep" value={sleptToday?.score} sub={sleptToday ? duration(sleptToday.duration_s) : "—"} />
          <Stat label="Body battery" value={sleptToday?.body_battery_wake} sub="at wake" />
          <Stat label="HRV" value={sleptToday?.hrv?.last_night ?? sleptToday?.avg_hrv} sub={sleptToday?.hrv?.status ? titleCase(sleptToday.hrv.status) : "ms"} />
          <Stat label="Resting HR" value={sleptToday?.resting_hr} sub="bpm" />
        </button>
      </section>

      <section className="card ph-week">
        <div className="ph-week-head">
          <button className="ph-arrow back" onClick={() => shiftWeek(-1)} aria-label="Previous week"><Icon name="chevron" size={18} /></button>
          <h2>{rangeLabel}</h2>
          <button className="ph-arrow" onClick={() => shiftWeek(1)} aria-label="Next week"><Icon name="chevron" size={18} /></button>
        </div>
        <div className="ph-days">
          {days.map((d, i) => {
            const chips = chipsFor(d, events, acts);
            return (
              <button key={d} className={`ph-day ${d === today ? "today" : ""} ${d === day ? "sel" : ""} ${d < today ? "past" : ""}`} onClick={() => setDay(d)}>
                <span className="wd">{WEEKDAYS[i]}</span>
                <span className="dn">{parseDay(d).getDate()}</span>
                <span className="chips">
                  {chips.slice(0, 3).map((c) => (
                    <span key={c.key} className={`ph-chip ${c.done ? "done" : ""} ${c.kind ? "" : "line"}`} style={{ "--c": c.color } as React.CSSProperties} title={c.label}>
                      {c.kind && <Icon name={c.kind} size={13} />}
                    </span>
                  ))}
                  {chips.length > 3 && <span className="more">+{chips.length - 3}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <Agenda plan={plan} day={day} today={today} configured={upcoming.configured} onAddCalendar={onAddCalendar} />

      {meals && (
        <button className="card ph-home-meals" onClick={onMeals}>
          <div className="ph-card-label">
            <span>Meals{day === today ? " today" : ""}</span>
            {totals(meals).counted > 0 && <span className="tot">{macroLine(totals(meals))}</span>}
          </div>
          {!meals.length ? (
            <div className="ph-meal-empty">Nothing planned</div>
          ) : (
            meals.map((m) => (
              <div key={m.id} className="ph-hm-row">
                <span className="slot">{m.slot}</span>
                <span className="name">{m.name}</span>
                <span className="k">{m.kcal != null ? `${m.kcal} kcal` : ""}</span>
              </div>
            ))
          )}
        </button>
      )}

      {latest && (
        <button className="card ph-latest" onClick={() => onOpen(latest.sport === "run" || latest.sport === "ride" || latest.sport === "swim" ? latest.sport : "training")}>
          <div className="ph-card-label">Latest workout</div>
          <div className="ph-latest-row">
            <span className="ph-emoji" style={{ "--c": `var(--sport-${latest.sport})` } as React.CSSProperties}><Icon name={latest.sport as Sport} size={22} /></span>
            <div className="ph-latest-main">
              <div className="title">{latest.name}</div>
              <div className="meta">{parseDay(latest.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</div>
            </div>
            <Icon name="chevron" size={18} className="ph-chev" />
          </div>
          <div className="ph-latest-stats">
            {latest.distance_m ? <div><b>{km(latest.distance_m)}</b><span>distance</span></div> : null}
            <div><b>{duration(latest.duration_s)}</b><span>time</span></div>
            {latest.training_load != null && <div><b>{Math.round(latest.training_load)}</b><span>load</span></div>}
            {latest.aerobic_te != null && <div><b>{latest.aerobic_te.toFixed(1)}</b><span>aerobic TE</span></div>}
          </div>
        </button>
      )}

      <WeeklyChecklist week={week} onTick={tick} />
    </div>
  );
}

function Agenda({
  plan, day, today, configured, onAddCalendar,
}: { plan: DayPlan | null; day: string; today: string; configured: boolean; onAddCalendar: () => void }) {
  const label = day === today ? "Today's schedule" : day === isoDay(addDays(parseDay(today), 1)) ? "Tomorrow" : day === isoDay(addDays(parseDay(today), -1)) ? "Yesterday" : parseDay(day).toLocaleDateString(undefined, { weekday: "long" });
  const date = parseDay(day).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  const nowHm = new Date().toTimeString().slice(0, 5);

  const allDay = plan?.events.filter((e) => e.all_day) ?? [];
  const timed = plan?.events.filter((e) => !e.all_day) ?? [];
  type Row = { at: string; node: React.ReactNode; key: string };
  const rows: Row[] = [
    ...timed.map((e) => ({ at: clock(e.start), key: e.id, node: <EventRow e={e} past={day < today || (day === today && clock(e.end) < nowHm)} /> })),
    ...(plan?.unplanned_activities ?? []).map((a) => ({
      at: clock(a.start), key: `a${a.id}`,
      node: (
        <div className="ph-ev done" style={{ "--c": `var(--sport-${a.sport})` } as React.CSSProperties}>
          <span className="t">{clock(a.start)}</span>
          <span className="bar" />
          <span className="body"><span className="title"><Icon name={a.sport} size={15} />{a.name}</span><span className="sub">Done · {[a.distance_m ? km(a.distance_m) : null, duration(a.duration_s)].filter(Boolean).join(" · ")}</span></span>
          <span className="tick"><Icon name="check" size={13} /></span>
        </div>
      ),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const nowAt = day === today ? rows.findIndex((r) => r.at > nowHm) : -1;

  return (
    <section className="card ph-agenda">
      <div className="card-head">
        <h2>{label}</h2>
        <span className="muted">{date}</span>
      </div>
      {!plan ? (
        <div className="empty">Loading…</div>
      ) : (
        <>
          {allDay.map((e) => (
            <div key={e.id} className="ph-allday" style={{ "--c": e.sport ? `var(--sport-${e.sport})` : `var(--cat-${e.category})` } as React.CSSProperties}>{e.title}</div>
          ))}
          {rows.length === 0 && !allDay.length && <div className="empty">Nothing scheduled.</div>}
          <div className="ph-evs">
            {rows.map((r, i) => (
              <div key={r.key}>
                {i === nowAt && <div className="ph-now"><span>{nowHm}</span></div>}
                {r.node}
              </div>
            ))}
            {day === today && rows.length > 0 && nowAt === -1 && <div className="ph-now"><span>{nowHm}</span></div>}
          </div>
          {!configured && (
            <button className="ph-link" onClick={onAddCalendar}>Connect Google Calendar to see your events here</button>
          )}
        </>
      )}
    </section>
  );
}

function EventRow({ e, past }: { e: CalEvent; past: boolean }) {
  const done = e.completed_by;
  const color = e.sport ? `var(--sport-${e.sport})` : `var(--cat-${e.category})`;
  const sub = done
    ? `Done · ${[done.distance_m ? km(done.distance_m) : null, duration(done.duration_s)].filter(Boolean).join(" · ")}`
    : [`${clock(e.start)}–${clock(e.end)}`, e.location, e.key_reason ? "★ key session" : null].filter(Boolean).join(" · ");
  return (
    <div className={`ph-ev ${done ? "done" : ""} ${past && !done ? "past" : ""}`} style={{ "--c": color } as React.CSSProperties}>
      <span className="t">{clock(e.start)}</span>
      <span className="bar" />
      <span className="body">
        <span className="title">{e.sport && <Icon name={e.sport} size={15} />}{e.title}</span>
        <span className="sub">{sub || titleCase(e.category)}</span>
      </span>
      {done && <span className="tick"><Icon name="check" size={13} /></span>}
    </div>
  );
}

function Ring({ value }: { value: number | null }) {
  const r = 34, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <svg className="ph-ring" width="84" height="84" viewBox="0 0 84 84" aria-hidden>
      <circle cx="42" cy="42" r={r} className="track" />
      <circle cx="42" cy="42" r={r} className="arc" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 42 42)" />
      <text x="42" y="43" textAnchor="middle" dominantBaseline="middle">{value ?? "—"}</text>
    </svg>
  );
}

function Stat({ label, value, sub }: { label: string; value: number | null | undefined; sub: string }) {
  return (
    <span className="ph-stat">
      <span className="lbl">{label}</span>
      <span className="val">{value == null ? "—" : Math.round(value)}</span>
      <span className="sub">{sub}</span>
    </span>
  );
}
