/**
 * Feeds the home-screen widget (android-widget/, native): the timeline of yesterday
 * to six days ahead, worked out here exactly as the Home schedule's Blocks view does.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { api } from "../api";
import { addDays, isoDay } from "../format";
import type { Readiness } from "../types";
import { buildDay, freeSlots, lanes, windowMinutes } from "./DaySchedule";
import { sortMeals } from "./MealsView";
import { savedTheme } from "./theme";

const DayWidget = registerPlugin<{ update(o: { data: string }): Promise<void> }>("DayWidget");

/** "var(--sport-run)" -> "sport-run": the widget has the same palette by name. */
const colorKey = (c: string) => c.match(/var\(--([\w-]+)\)/)?.[1] ?? "cat-other";

async function dayPayload(day: string) {
  const [plan, meals] = await Promise.all([
    api.day(day),
    api.meals(day, day).then((r) => (r.configured ? sortMeals(r.meals) : [])).catch(() => []),
  ]);
  const { allDay, items } = buildDay(plan, meals);
  const { from, to } = windowMinutes(plan);
  const fg = items.filter((i) => !i.background);
  const lane = lanes(fg);
  return {
    date: day,
    from, to,
    allDay: allDay.map((e) => e.title),
    items: items.map((i) => ({
      s: i.start, e: i.end, t: i.title, c: colorKey(i.color), done: i.done, bg: i.background,
      lane: lane.get(i.key)?.lane ?? 0, of: lane.get(i.key)?.of ?? 1,
      icon: i.icon ?? null,
    })),
    free: freeSlots(items, from, to).map((f) => ({ s: f.start, e: f.end })),
  };
}

/** Hand the widget fresh data (no-op outside the Android app). */
export async function updateWidget(readiness: Readiness | null) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const today = isoDay(new Date());
    // yesterday to six days ahead: what the widget's ‹ › buttons can step through
    const days = await Promise.all([-1, 0, 1, 2, 3, 4, 5, 6].map((n) => (n === 0 ? today : isoDay(addDays(new Date(), n)))).map(dayPayload));
    const data = {
      generated: new Date().toISOString(),
      theme: savedTheme(),
      readiness: readiness?.score ? { value: readiness.score.value, band: readiness.score.band, label: readiness.score.label } : null,
      days,
    };
    await DayWidget.update({ data: JSON.stringify(data) });
  } catch {
    /* the widget keeps its last picture */
  }
}
