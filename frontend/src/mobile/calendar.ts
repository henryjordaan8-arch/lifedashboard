/**
 * Google Calendar on the phone: the secret iCal addresses you paste in the app,
 * fetched natively and expanded (recurring events included) with ical.js.
 * Port of backend/app/calendar_feed.py; keep the keyword lists in step.
 */
import { CapacitorHttp } from "@capacitor/core";
import ICAL from "ical.js";
import type { CalEvent, Category, Meal, MealSlot, Sport } from "../types";
import { keyReason } from "./sport";

const URLS_KEY = "ld.calendar.urls";
const CACHE_MS = 15 * 60 * 1000;
const CATEGORIES: Category[] = ["training", "work", "study", "reading", "personal", "other"];

const KEYWORDS: Record<string, string[]> = {
  study: ["study", "lecture", "class", "exam", "revision", "revise", "tutorial", "assignment", "seminar", "lab",
    "course", "homework", "thesis"],
  reading: ["read", "reading", "book", "kindle", "audiobook"],
  personal: ["breakfast", "lunch", "dinner", "meal", "groceries", "shopping", "errands", "doctor", "dentist", "haircut",
    "family", "friends", "social", "date night", "chores", "cleaning", "cook", "cooking", "commute", "travel"],
  work: ["work", "meeting", "call", "standup", "stand-up", "sync", "1:1", "shift", "client", "interview", "review",
    "office", "deadline"],
};
const SPORT_BY_TITLE: [Sport, RegExp][] = [
  ["run", /\b(run|runs|running|jog|tempo|intervals?|parkrun|fartlek|strides|long run|easy run)\b/],
  ["ride", /\b(ride|bike|cycl\w*|zwift|spin|trainer|turbo|ftp|sweet\s?spot|over[\s-]?unders?)\b/],
  ["swim", /\b(swim\w*|pool|open water)\b/],
  ["strength", /\b(strength|gym|weights?|lift\w*|core|mobility|s&c)\b/],
];
const CALL_WORDS = ["call", "calls"];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasWord = (text: string, words: string[]) =>
  words.some((w) => new RegExp(`(?<!\\w)${escape(w.toLowerCase())}(?!\\w)`).test(text));

function sportFromTitle(title: string): Sport | "other" {
  const text = title.toLowerCase();
  return SPORT_BY_TITLE.find(([, re]) => re.test(text))?.[0] ?? "other";
}

function classify(title: string): Category {
  if (sportFromTitle(title) !== "other") return "training";
  const text = title.toLowerCase();
  for (const cat of ["study", "work", "reading", "personal"] as const) if (hasWord(text, KEYWORDS[cat])) return cat;
  return "other";
}

export const isCall = (title: string) => hasWord(title.toLowerCase(), CALL_WORDS);

// ---------- settings: one address per line, optionally "study: https://…" ----------

/** meals: a calendar of meals (its line starts with "meals:"), shown on the Meals tab only. */
export interface Source { category: Category | null; meals?: boolean; coach?: boolean; url: string }

export function sources(): Source[] {
  return parseSources(localStorage.getItem(URLS_KEY) ?? "");
}
export const sourcesText = () => localStorage.getItem(URLS_KEY) ?? "";
export function saveSources(text: string) {
  localStorage.setItem(URLS_KEY, text.trim());
  feeds.clear();
}
export function parseSources(text: string): Source[] {
  return text.split(/\n+/).map((l) => l.trim()).filter(Boolean).flatMap((line) => {
    const m = line.match(/^(\w+)\s*:\s*((?:https?|webcal):\/\/\S+)$/i);
    const prefix = m?.[1].toLowerCase();
    const meals = prefix === "meals" || prefix === "meal";
    const coach = prefix === "coach"; // the AI coach's calendar: shown as usual, and scanned for [garmin] blocks
    const cat = prefix && CATEGORIES.includes(prefix as Category) ? (prefix as Category) : null;
    const url = (cat || meals || coach ? m![2] : line).replace(/^webcal:\/\//i, "https://");
    return /^https?:\/\//i.test(url) ? [{ category: cat, meals, coach, url }] : [];
  });
}

// ---------- fetch + expand ----------

const feeds = new Map<string, { at: number; comp: ICAL.Component }>();

async function feed(url: string): Promise<ICAL.Component> {
  const hit = feeds.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.comp;
  const res = await CapacitorHttp.get({ url, responseType: "text" });
  if (res.status >= 400) throw new Error(`calendar HTTP ${res.status}`);
  const comp = new ICAL.Component(ICAL.parse(String(res.data)));
  for (const tz of comp.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(tz);
  feeds.set(url, { at: Date.now(), comp });
  return comp;
}

const pad = (n: number) => String(n).padStart(2, "0");
function local(t: ICAL.Time): string {
  if (t.isDate) return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
  const d = t.toJSDate();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

function toEvent(item: ICAL.Event, start: ICAL.Time, end: ICAL.Time, category: Category | null): CalEvent {
  const title = item.summary || "Untitled";
  const s = local(start);
  const cat = category ?? classify(title);
  const sport = cat === "training" ? (sportFromTitle(title) as Sport) : null;
  return {
    id: hash(`${item.uid || title}|${s}`),
    title,
    start: s,
    end: local(end),
    all_day: start.isDate,
    category: cat,
    sport,
    key_reason: cat === "training" ? keyReason(title, sport) : title.includes("★") || title.includes("⭐") ? "starred" : null,
    description: item.description?.trim() || null,
    location: item.location?.trim() || null,
  };
}

type Occurrence = { item: ICAL.Event; start: ICAL.Time; end: ICAL.Time };

/** Every occurrence (recurring ones expanded) overlapping [from, to) ms in one calendar. */
function occurrences(comp: ICAL.Component, from: number, to: number): Occurrence[] {
  const out: Occurrence[] = [];
  const all = comp.getAllSubcomponents("vevent").map((v) => new ICAL.Event(v));
  const masters = new Map<string, ICAL.Event>();
  for (const e of all) if (!e.isRecurrenceException()) masters.set(e.uid, e);
  for (const e of all) if (e.isRecurrenceException()) masters.get(e.uid)?.relateException(e);

  for (const ev of masters.values()) {
    if (!ev.startDate) continue;
    if (!ev.isRecurring()) {
      const s = ev.startDate, e = ev.endDate ?? ev.startDate;
      if (e.toJSDate().getTime() > from && s.toJSDate().getTime() < to) out.push({ item: ev, start: s, end: e });
      continue;
    }
    const it = ev.iterator();
    for (let next = it.next(), n = 0; next && n < 5000; next = it.next(), n++) {
      if (next.toJSDate().getTime() >= to) break;
      const o = ev.getOccurrenceDetails(next);
      if (o.endDate.toJSDate().getTime() > from) out.push({ item: o.item, start: o.startDate, end: o.endDate });
    }
  }
  return out;
}

// Meals can live in your usual calendar: any event with a meal word in its title is a meal.
const MEAL_TITLE = /\b(breakfast|brekkie|brunch|lunch|dinner|supper|snacks?|meal|shake)\b/i;
const NOT_A_MEAL = /\bmeal[\s-]?prep\b/i;

/** A meal: everything in a "meals:" calendar, or an event titled like one in an uncategorised or personal calendar. */
export function isMeal(src: Source, title: string): boolean {
  if (src.meals) return true;
  if (src.category && src.category !== "personal") return false;
  return MEAL_TITLE.test(title) && !NOT_A_MEAL.test(title);
}

async function fromSources(start: string, end: string, meals: boolean): Promise<{ src: Source; o: Occurrence }[]> {
  const from = new Date(`${start}T00:00:00`).getTime();
  const to = new Date(`${end}T00:00:00`).getTime();
  const out: { src: Source; o: Occurrence }[] = [];
  for (const src of sources()) {
    try {
      for (const o of occurrences(await feed(src.url), from, to)) {
        if (isMeal(src, o.item.summary || "") === meals) out.push({ src, o });
      }
    } catch {
      /* one broken calendar shouldn't hide the rest (and never log the secret URL) */
    }
  }
  return out;
}

/** Events overlapping [start, end) (local days, YYYY-MM-DD), from every calendar except meal ones. */
export async function eventsBetween(start: string, end: string): Promise<CalEvent[]> {
  return (await fromSources(start, end, false))
    .map(({ src, o }) => toEvent(o.item, o.start, o.end, src.category))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/** Meals are read from every calendar, so any calendar set up is enough. */
export const hasCoachCalendar = () => sources().some((s) => s.coach);

/** Events of the coach calendar(s) in [start, end), raw enough for the Garmin workouts panel. */
export async function coachEventsBetween(start: string, end: string) {
  const from = new Date(`${start}T00:00:00`).getTime();
  const to = new Date(`${end}T00:00:00`).getTime();
  const out: { uid: string; title: string; start: string; description: string; status: string | null }[] = [];
  for (const src of sources()) {
    if (!src.coach) continue;
    try {
      for (const o of occurrences(await feed(src.url), from, to)) {
        out.push({
          uid: o.item.uid || hash(`${o.item.summary}|${local(o.start)}`),
          title: o.item.summary || "Untitled",
          start: local(o.start),
          description: o.item.description ?? "",
          status: String(o.item.component.getFirstPropertyValue("status") ?? "").toUpperCase() || null,
        });
      }
    } catch {
      /* a broken calendar never stops the rest (and the secret URL is never logged) */
    }
  }
  return out;
}

export const hasMealCalendar = () => sources().length > 0;

// ---------- meals ----------

const SLOTS: [MealSlot, RegExp][] = [
  ["breakfast", /^\s*(breakfast|brekkie|bfast|brunch)\b/i],
  ["lunch", /^\s*lunch\b/i],
  ["dinner", /^\s*(dinner|supper)\b/i],
  ["snack", /^\s*(snacks?|pre[- ]?workout|post[- ]?workout|shake)\b/i],
];

/** "Lunch: chicken & rice" or "Chicken & rice lunch" -> lunch; no meal word -> by the time of day. */
function slotOf(title: string, at: string, allDay: boolean): MealSlot {
  const hit = SLOTS.find(([, re]) => re.test(title)) ?? SLOTS.find(([, re]) => new RegExp(re.source.replace("^\\s*", "\\b"), "i").test(title));
  if (hit) return hit[0];
  if (allDay) return "snack";
  const h = Number(at.slice(11, 13)) + Number(at.slice(14, 16)) / 60;
  return h < 10.5 ? "breakfast" : h < 15 ? "lunch" : h < 17 ? "snack" : "dinner";
}

/** Google sends notes as HTML; keep the text, one line per paragraph. */
function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .trim();
}

const MACROS: [keyof Pick<Meal, "kcal" | "protein" | "carbs" | "fat">, string][] = [
  ["kcal", "kcal|cal|calories|kj"],
  ["protein", "p|pro|protein"],
  ["carbs", "c|carb|carbs|carbohydrates?"],
  ["fat", "f|fat|fats"],
];

/** Macros from the notes: "kcal 550 · P 40 · C 60 · F 15", "Protein: 40", "550 kcal, 40g protein", "P40/C60/F15".
 *  "word number" is tried first, so "kcal 450 P 28" never reads 450 as protein. */
export function parseMacros(notes: string) {
  const out: Partial<Record<"kcal" | "protein" | "carbs" | "fat", number>> = {};
  const n = "(\\d+(?:[.,]\\d+)?)";
  for (const [key, words] of MACROS) {
    const wordFirst = new RegExp(`(?:^|[^a-z])(?:${words})[ \\t]*[:=]?[ \\t]*${n}`, "i");
    const numberFirst = new RegExp(`(?:^|[^\\d.,])${n}[ \\t]*(?:g|grams?)?[ \\t]*(?:${words})(?![a-z])`, "i");
    const m = notes.match(wordFirst) ?? notes.match(numberFirst);
    if (!m) continue;
    let v = Number(m[1].replace(",", "."));
    if (key === "kcal" && /kj/i.test(m[0])) v = v / 4.184;
    out[key] = Math.round(v);
  }
  return out;
}

/** Meals from the meal calendars, [start, end) local days. */
export async function mealsBetween(start: string, end: string): Promise<Meal[]> {
  return (await fromSources(start, end, true))
    .map(({ o }) => {
      const title = o.item.summary || "Meal";
      const at = local(o.start);
      const notes = plainText(o.item.description ?? "");
      const slot = slotOf(title, at, o.start.isDate);
      // "Lunch: tuna wrap" -> "Tuna wrap"; "Lunch with Sam" stays as it is.
      const lead = SLOTS.find(([s]) => s === slot)![1];
      const rest = title.replace(lead, "");
      const name = rest !== title && /^\s*[:·—–|-]/.test(rest) ? rest.replace(/^[\s:·—–|-]+/, "").trim() || title : title;
      return {
        id: hash(`${o.item.uid || title}|${at}`),
        date: at.slice(0, 10),
        start: at,
        all_day: o.start.isDate,
        slot,
        name,
        ...parseMacros(notes),
        // the notes without the macro line, as a short description (ingredients etc.)
        notes: notes.split("\n").filter((l) => !Object.keys(parseMacros(l)).length).join("\n").trim() || null,
      } as Meal;
    })
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}
