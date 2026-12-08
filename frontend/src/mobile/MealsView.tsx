import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { addDays, isoDay, parseDay } from "../format";
import type { Meal, MealSlot } from "../types";
import { Icon } from "./icons";

const SLOTS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "snack", label: "Snack" },
  { id: "dinner", label: "Dinner" },
];
const SLOT_LABEL = Object.fromEntries(SLOTS.map((s) => [s.id, s.label])) as Record<MealSlot, string>;
const ORDER: Record<MealSlot, number> = { breakfast: 0, lunch: 1, snack: 2, dinner: 3 };

const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });

type Totals = { kcal: number; protein: number; carbs: number; fat: number; counted: number };
export function totals(meals: Meal[]): Totals {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, counted: 0 };
  for (const m of meals) {
    if (m.kcal == null && m.protein == null && m.carbs == null && m.fat == null) continue;
    t.counted++;
    t.kcal += m.kcal ?? 0;
    t.protein += m.protein ?? 0;
    t.carbs += m.carbs ?? 0;
    t.fat += m.fat ?? 0;
  }
  return t;
}

/** "550 kcal · P 40 · C 60 · F 15", leaving out what wasn't given. */
export function macroLine(m: { kcal?: number; protein?: number; carbs?: number; fat?: number }): string {
  return [
    m.kcal != null ? `${fmt(m.kcal)} kcal` : null,
    m.protein != null ? `P ${fmt(m.protein)}` : null,
    m.carbs != null ? `C ${fmt(m.carbs)}` : null,
    m.fat != null ? `F ${fmt(m.fat)}` : null,
  ].filter(Boolean).join(" · ");
}

export const sortMeals = (ms: Meal[]) => [...ms].sort((a, b) => ORDER[a.slot] - ORDER[b.slot] || a.start.localeCompare(b.start));

/** The Meals tab: the week's meal plan from the Meals calendar, day by day, with macros. */
export function MealsView({ refreshKey, onSetUp }: { refreshKey: number; onSetUp: () => void }) {
  const today = isoDay(new Date());
  const [weekStart, setWeekStart] = useState(() => isoDay(mondayOf(new Date())));
  const [res, setRes] = useState<{ configured: boolean; meals: Meal[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const todayRef = useRef<HTMLElement | null>(null);
  const scrolled = useRef(false);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => isoDay(addDays(parseDay(weekStart), i))), [weekStart]);

  useEffect(() => {
    let live = true;
    setErr(null);
    api.meals(days[0], days[6])
      .then((r) => live && setRes(r))
      .catch((e) => live && (setErr(e instanceof Error ? e.message : String(e)), setRes(null)));
    return () => {
      live = false;
    };
  }, [days, refreshKey]);

  // Open on today the first time.
  useEffect(() => {
    if (res && !scrolled.current && todayRef.current) {
      scrolled.current = true;
      todayRef.current.scrollIntoView({ block: "start" });
      window.scrollBy(0, -12);
    }
  }, [res]);

  const byDay = useMemo(() => {
    const m: Record<string, Meal[]> = {};
    for (const d of days) m[d] = [];
    for (const meal of res?.meals ?? []) m[meal.date]?.push(meal);
    for (const d of days) m[d] = sortMeals(m[d]);
    return m;
  }, [res, days]);

  if (res && !res.configured) {
    return (
      <section className="card ph-meals-setup">
        <div className="ph-emoji" style={{ "--c": "var(--cat-personal)" } as React.CSSProperties}><Icon name="meals" size={22} /></div>
        <h2>Plan your meals in Google Calendar</h2>
        <ol>
          <li>Add your Google Calendar to the app. Meals are read from the same calendar as everything else.</li>
          <li>Any event with <b>Breakfast</b>, <b>Lunch</b>, <b>Snack</b> or <b>Dinner</b> in its title counts as a meal, e.g. <i>Lunch: chicken &amp; rice</i>.</li>
          <li>For macros, add a line to the event's notes, e.g. <code>kcal 550 · P 40 · C 60 · F 15</code>.</li>
        </ol>
        <button className="ph-primary" onClick={onSetUp}>Add your Google Calendar</button>
      </section>
    );
  }

  const week = totals(res?.meals ?? []);
  const plannedDays = days.filter((d) => byDay[d].length).length;
  const daysWithMacros = days.filter((d) => totals(byDay[d]).counted).length;
  const avg = (v: number) => Math.round(v / Math.max(1, daysWithMacros));
  const rangeLabel = `${parseDay(days[0]).toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${parseDay(days[6]).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  const shift = (n: number) => {
    scrolled.current = true;
    setWeekStart(isoDay(addDays(parseDay(weekStart), 7 * n)));
  };

  return (
    <div className="ph-stack">
      <section className="card ph-meal-week">
        <div className="ph-week-head">
          <button className="ph-arrow back" onClick={() => shift(-1)} aria-label="Previous week"><Icon name="chevron" size={18} /></button>
          <h2>{rangeLabel}</h2>
          <button className="ph-arrow" onClick={() => shift(1)} aria-label="Next week"><Icon name="chevron" size={18} /></button>
        </div>
        {/* which days have which meals: a dot per slot */}
        <div className="ph-meal-grid" role="table" aria-label="Meals planned this week">
          <span />
          {days.map((d) => (
            <span key={d} className={`hd ${d === today ? "today" : ""}`}>{parseDay(d).toLocaleDateString(undefined, { weekday: "narrow" })}</span>
          ))}
          {SLOTS.map((s) => (
            <MealRow key={s.id} label={s.label} cells={days.map((d) => byDay[d].filter((m) => m.slot === s.id).length)} />
          ))}
        </div>
        <div className="ph-meal-sum">
          <div><b>{plannedDays}/7</b><span>days planned</span></div>
          <div><b>{daysWithMacros ? fmt(avg(week.kcal)) : "—"}</b><span>avg kcal / day</span></div>
          <div><b>{daysWithMacros ? `${avg(week.protein)} g` : "—"}</b><span>avg protein</span></div>
          <div><b>{daysWithMacros ? `${avg(week.carbs)} · ${avg(week.fat)}` : "—"}</b><span>avg C · F (g)</span></div>
        </div>
      </section>

      {res && !res.meals.length && (
        <div className="card ph-meal-hint">
          No meals found this week. Meals are calendar events with <b>Breakfast</b>, <b>Lunch</b>, <b>Snack</b> or <b>Dinner</b> in the
          title; put macros in the notes, e.g. <code>kcal 550 · P 40 · C 60 · F 15</code>.
        </div>
      )}
      {err && <div className="card empty">Couldn't load the Meals calendar: {err}</div>}
      {!res && !err && <div className="card empty">Loading…</div>}

      {res && days.map((d) => {
        const meals = byDay[d];
        const t = totals(meals);
        return (
          <section key={d} className={`card ph-meal-day ${d === today ? "today" : ""} ${d < today ? "past" : ""}`}
            ref={d === today ? (el) => { todayRef.current = el; } : undefined}>
            <div className="ph-meal-day-head">
              <h2>
                {parseDay(d).toLocaleDateString(undefined, { weekday: "long" })}
                {d === today && <span className="ph-today-tag">Today</span>}
              </h2>
              <span className="muted">{parseDay(d).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
            </div>
            {t.counted > 0 && <div className="ph-meal-total">{macroLine(t)}{t.counted < meals.length ? ` · ${meals.length - t.counted} without macros` : ""}</div>}
            {!meals.length ? (
              <div className="ph-meal-empty">Nothing planned</div>
            ) : (
              <div className="ph-meal-list">
                {meals.map((m) => (
                  <button key={m.id} className={`ph-meal ${open === m.id ? "open" : ""}`} onClick={() => setOpen(open === m.id ? null : m.id)}>
                    <span className="slot">{SLOT_LABEL[m.slot]}{!m.all_day && <span className="t">{m.start.slice(11, 16)}</span>}</span>
                    <span className="body">
                      <span className="name">{m.name}</span>
                      {m.notes && <span className="notes">{m.notes}</span>}
                    </span>
                    <span className="mac">
                      {m.kcal != null && <b>{fmt(m.kcal)}</b>}
                      {(m.protein != null || m.carbs != null || m.fat != null) && (
                        <span>{[m.protein != null && `P${m.protein}`, m.carbs != null && `C${m.carbs}`, m.fat != null && `F${m.fat}`].filter(Boolean).join(" ")}</span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function MealRow({ label, cells }: { label: string; cells: number[] }) {
  return (
    <>
      <span className="lbl">{label}</span>
      {cells.map((n, i) => (
        <span key={i} className={`cell ${n ? "on" : ""}`} title={n ? `${n} planned` : "nothing planned"} />
      ))}
    </>
  );
}
