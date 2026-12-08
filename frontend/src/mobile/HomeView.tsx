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

      <Glance plan={plan} meals={meals} day={day} today={today} onTraining={() => onOpen("training")} onMeals={onMeals} />

      <Agenda plan={plan} meals={meals ?? []} day={day} today={today} configured={upcoming.configured} onAddCalendar={onAddCalendar} />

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

/** The day at a glance: training and meals side by side (study can join later). */
function Glance({
  plan, meals, day, today, onTraining, onMeals,
}: { plan: DayPlan | null; meals: Meal[] | null; day: string; today: string; onTraining: () => void; onMeals: () => void }) {
  if (!plan) return null;
  const planned = plan.events.filter((e) => e.category === "training");
  const extra = plan.unplanned_activities;
  type T = { key: string; sport: Sport; title: string; sub: string; done: boolean };
  const items: T[] = [
    ...planned.map((e) => ({
      key: e.id, sport: (e.sport ?? "other") as Sport, title: e.title, done: !!e.completed_by,
      sub: e.completed_by
        ? [e.completed_by.distance_m ? km(e.completed_by.distance_m) : null, duration(e.completed_by.duration_s)].filter(Boolean).join(" · ")
        : e.all_day ? "today" : `${clock(e.start)}–${clock(e.end)}`,
    })),
    ...extra.map((a) => ({
      key: `a${a.id}`, sport: a.sport, title: a.name, done: true,
      sub: [a.distance_m ? km(a.distance_m) : null, duration(a.duration_s)].filter(Boolean).join(" · "),
    })),
  ];
  const t = meals ? totals(meals) : null;
  const isToday = day === today;
  return (
    <section className="card ph-glance">
      <button className="ph-glance-col" onClick={onTraining}>
        <span className="lbl"><Icon name="fitness" size={15} />Training</span>
        {!items.length ? (
          <span className="none">{day < today ? "No training" : "Rest day"}</span>
        ) : (
          items.slice(0, 3).map((it) => (
            <span key={it.key} className={`ph-glance-item ${it.done ? "done" : ""}`} style={{ "--c": `var(--sport-${it.sport})` } as React.CSSProperties}>
              <span className="ic-wrap">{it.done ? <Icon name="check" size={13} /> : <Icon name={it.sport} size={14} />}</span>
              <span className="txt"><span className="title">{it.title}</span><span className="sub">{it.done ? `Done · ${it.sub}` : it.sub}</span></span>
            </span>
          ))
        )}
      </button>
      <button className="ph-glance-col" onClick={onMeals}>
        <span className="lbl"><Icon name="meals" size={15} />Meals</span>
        {meals == null ? (
          <span className="none">Add a Meals calendar</span>
        ) : !meals.length ? (
          <span className="none">Nothing planned</span>
        ) : (
          <>
            <span className="big">{t && t.counted ? `${t.kcal.toLocaleString()} kcal` : `${meals.length} planned`}</span>
            {t && t.counted > 0 && <span className="sub">P {t.protein} · C {t.carbs} · F {t.fat}</span>}
            <span className="slots">
              {(["breakfast", "lunch", "snack", "dinner"] as const).map((sl) => (
                <span key={sl} className={meals.some((m) => m.slot === sl) ? "on" : ""} title={sl}>{sl[0].toUpperCase()}</span>
              ))}
            </span>
            {isToday && <NextMeal meals={meals} />}
          </>
        )}
      </button>
    </section>
  );
}

function NextMeal({ meals }: { meals: Meal[] }) {
  const now = new Date().toTimeString().slice(0, 5);
  const next = meals.find((m) => !m.all_day && m.start.slice(11, 16) >= now);
  return next ? <span className="sub next">Next: {next.name} {next.start.slice(11, 16)}</span> : null;
}

const MEAL_WORD: Record<string, RegExp> = {
  breakfast: /\b(breakfast|brekkie)\b/i, lunch: /\blunch\b/i, dinner: /\b(dinner|supper)\b/i, snack: /\bsnacks?\b/i,
};

function Agenda({
  plan, meals, day, today, configured, onAddCalendar,
}: { plan: DayPlan | null; meals: Meal[]; day: string; today: string; configured: boolean; onAddCalendar: () => void }) {
  const label = day === today ? "Today's schedule" : day === isoDay(addDays(parseDay(today), 1)) ? "Tomorrow" : day === isoDay(addDays(parseDay(today), -1)) ? "Yesterday" : parseDay(day).toLocaleDateString(undefined, { weekday: "long" });
  const date = parseDay(day).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  const nowHm = new Date().toTimeString().slice(0, 5);

  const allDay = plan?.events.filter((e) => e.all_day) ?? [];
  // A routine "Dinner" block gives way to the planned dinner from the Meals calendar.
  const timed = (plan?.events.filter((e) => !e.all_day) ?? []).filter(
    (e) => !(e.category !== "training" && meals.some((m) => MEAL_WORD[m.slot].test(e.title))),
  );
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
    ...meals.filter((m) => !m.all_day).map((m) => ({
      at: m.start.slice(11, 16), key: `m${m.id}`,
      node: (
        <div className={`ph-ev meal ${day < today || (day === today && m.start.slice(11, 16) < nowHm) ? "past" : ""}`}>
          <span className="t">{m.start.slice(11, 16)}</span>
          <span className="bar" />
          <span className="body">
            <span className="title"><Icon name="meals" size={15} />{m.name}</span>
            <span className="sub">{[titleCase(m.slot), macroLine(m)].filter(Boolean).join(" · ")}</span>
          </span>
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
