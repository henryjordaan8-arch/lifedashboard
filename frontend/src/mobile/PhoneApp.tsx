import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ago } from "../format";
import type { CalEvent, Readiness, SleepNight, SleepTargets, Status } from "../types";
import { FitnessView, type FitnessSection, SECTIONS } from "./FitnessView";
import { HomeView } from "./HomeView";
import { MealsView } from "./MealsView";
import { Icon } from "./icons";
import { savedTheme, setTheme, type Theme } from "./theme";
import { updateWidget } from "./widget";
import { APK_PAGE, applyNow, checkForUpdate, type UpdateState, WEB_BUILD } from "./ota";

const CoachExportSheet = lazy(() => import("./CoachExportSheet").then((m) => ({ default: m.CoachExportSheet })));
const CalendarSettings = lazy(() => import("../components/CalendarSettings").then((m) => ({ default: m.CalendarSettings })));

const DEFAULT_TARGETS: SleepTargets = { wake: "05:00", bed: "21:00" };

type Route = { tab: "home" } | { tab: "meals" } | { tab: "fitness"; section: FitnessSection };

function routeFromHash(): Route {
  const [, tab, section] = window.location.hash.split("/");
  if (tab === "fitness") {
    const s = SECTIONS.find((x) => x.id === section)?.id ?? "readiness";
    return { tab: "fitness", section: s };
  }
  if (tab === "meals") return { tab: "meals" };
  return { tab: "home" };
}
const go = (r: Route) => {
  window.location.hash = r.tab === "fitness" ? `#/fitness/${r.section}` : `#/${r.tab}`;
};

export interface Upcoming { configured: boolean; events: CalEvent[]; highlights?: CalEvent[] }

/** The Android app's own phone layout: Home (your day, calendar first) and Fitness. */
export function PhoneApp({ onSignOut }: { onSignOut: () => void }) {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [status, setStatus] = useState<Status | null>(null);
  const [nights, setNights] = useState<SleepNight[]>([]);
  const [targets, setTargets] = useState<SleepTargets>(DEFAULT_TARGETS);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [upcoming, setUpcoming] = useState<Upcoming>({ configured: true, events: [] });
  const [refreshKey, setRefreshKey] = useState(0);
  const [menu, setMenu] = useState(false);
  const [update, setUpdate] = useState<UpdateState>({ state: "current" });
  useEffect(() => {
    void checkForUpdate().then(setUpdate);
  }, []);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);
  const [theme, setThemeState] = useState<Theme>(savedTheme);
  const pickTheme = (t: Theme) => (setTheme(t), setThemeState(t), void updateWidget(readiness));

  useEffect(() => {
    const on = () => {
      setRoute(routeFromHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const load = useCallback(async () => {
    try {
      const [s, n, r, u] = await Promise.all([api.status(), api.sleep(91), api.readiness(), api.upcoming(14)]);
      setStatus(s);
      setNights(n.nights);
      setTargets(n.targets ?? DEFAULT_TARGETS);
      setReadiness(r);
      setUpcoming(u);
      setRefreshKey((k) => k + 1);
      void updateWidget(r);
    } catch {
      /* the status pill shows sync errors */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  // While syncing, poll so data appears as soon as it lands.
  useEffect(() => {
    if (!status?.syncing) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [status, load]);

  const syncNow = async () => {
    setMenu(false);
    setStatus((s) => (s ? { ...s, syncing: true } : s));
    try {
      await api.sync();
    } finally {
      await load();
    }
  };

  const pill = status?.last_error ? "Sync failed" : status?.syncing ? "Syncing…" : `Synced ${ago(status?.last_sync ?? null)}`;

  return (
    <div className="phone">
      <header className="ph-top">
        <div>
          <div className="ph-date">{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</div>
          <h1>{route.tab === "home" ? "Today" : route.tab === "meals" ? "Meals" : "Fitness"}</h1>
        </div>
        <div className="ph-top-actions">
          <button className="ph-coach-btn" onClick={() => setCoachOpen(true)} aria-label="Export for coach">
            <Icon name="export" size={17} /><span>Coach</span>
          </button>
          <button className={`ph-pill ${status?.last_error ? "err" : ""}`} onClick={() => setMenu(true)} title={status?.last_error ?? undefined}>
            <span className="dot" />
            {pill}
            <Icon name="more" size={18} className="ph-more" />
          </button>
        </div>
      </header>

      {route.tab === "fitness" && (
        <nav className="ph-subnav" aria-label="Fitness sections">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#/fitness/${s.id}`} className={route.section === s.id ? "on" : ""}>{s.label}</a>
          ))}
        </nav>
      )}

      {update.state === "ready" && (
        <button className="card ph-update" onClick={() => void applyNow(update.id)}>
          <b>Update ready</b> · version {update.version}<span>Restart now</span>
        </button>
      )}
      {update.state === "needs-apk" && (
        <a className="card ph-update" href={APK_PAGE} target="_blank" rel="noreferrer">
          <b>New version needs an app install</b> · {update.version}<span>Download</span>
        </a>
      )}

      {status?.last_error && <div className="card ph-error"><b>Garmin sync error:</b> {status.last_error}</div>}

      <main className="ph-main">
        {route.tab === "home" ? (
          <HomeView
            nights={nights} readiness={readiness} upcoming={upcoming} refreshKey={refreshKey}
            onOpen={(section) => go({ tab: "fitness", section })} onAddCalendar={() => setCalendarOpen(true)}
            onMeals={() => go({ tab: "meals" })}
          />
        ) : route.tab === "meals" ? (
          <MealsView refreshKey={refreshKey} onSetUp={() => setCalendarOpen(true)} />
        ) : (
          <FitnessView
            section={route.section} nights={nights} targets={targets} readiness={readiness} upcoming={upcoming} refreshKey={refreshKey}
            onAddCalendar={() => setCalendarOpen(true)}
          />
        )}
        <footer className="app-foot">Life Dashboard · version {status?.version ?? "—"}{WEB_BUILD ? ` · build ${WEB_BUILD}` : ""}</footer>
      </main>

      <nav className="ph-tabs" aria-label="Views">
        <a href="#/home" className={route.tab === "home" ? "on" : ""}><Icon name="home" size={22} />Home</a>
        <a href={`#/fitness/${route.tab === "fitness" ? route.section : "readiness"}`} className={route.tab === "fitness" ? "on" : ""}>
          <Icon name="fitness" size={22} />Fitness
        </a>
        <a href="#/meals" className={route.tab === "meals" ? "on" : ""}><Icon name="meals" size={22} />Meals</a>
      </nav>

      {menu && (
        <div className="ph-sheet-back" onClick={() => setMenu(false)}>
          <div className="ph-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Menu">
            <div className="ph-sheet-status">{status?.last_error ?? `Garmin · ${pill.toLowerCase()}`}</div>
            <div className="ph-sheet-label">Appearance</div>
            <div className="ph-theme" role="radiogroup" aria-label="Appearance">
              {(["system", "light", "dark"] as const).map((t) => (
                <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? "on" : ""} onClick={() => pickTheme(t)}>
                  {t === "system" ? "System" : t === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
            <button onClick={syncNow} disabled={status?.syncing}>Sync now</button>
            <button onClick={() => (setUpdate({ state: "current" }), void checkForUpdate().then(setUpdate))}>
              {update.state === "ready" ? "Update downloaded" : update.state === "needs-apk" ? "New APK available" : update.state === "error" ? "Update check failed · try again" : "Check for updates"}
            </button>
            <button onClick={() => (setMenu(false), setCalendarOpen(true))}>Google Calendar…</button>
            <button className="danger" onClick={() => (setMenu(false), onSignOut())}>Sign out</button>
            <button className="ghost" onClick={() => setMenu(false)}>Close</button>
          </div>
        </div>
      )}
      {coachOpen && (
        <Suspense fallback={null}>
          <CoachExportSheet syncedUntil={status?.last_sync?.slice(0, 10) ?? null} onClose={() => setCoachOpen(false)} />
        </Suspense>
      )}
      {calendarOpen && (
        <Suspense fallback={null}>
          <CalendarSettings onClose={() => (setCalendarOpen(false), load())} />
        </Suspense>
      )}
    </div>
  );
}
