import { useEffect, useState } from "react";
import { api } from "../api";
import { AlertsBar } from "../components/AlertsBar";
import { GarminWorkoutsCard } from "../components/GarminWorkoutsCard";
import { KeySessionsCard } from "../components/KeySessionsCard";
import { ReadinessCard } from "../components/ReadinessCard";
import { SleepCard } from "../components/SleepCard";
import { SleepTiming } from "../components/SleepTiming";
import { SportView } from "../components/SportView";
import { TrainingCalendar } from "../components/TrainingCalendar";
import { TrendsRow } from "../components/TrendsRow";
import { UpcomingCard } from "../components/UpcomingCard";
import type { CalEvent, Readiness, SleepNight, SleepTargets } from "../types";
import type { Upcoming } from "./PhoneApp";

export const SECTIONS = [
  { id: "readiness", label: "Readiness" },
  { id: "sleep", label: "Sleep" },
  { id: "training", label: "Training" },
  { id: "run", label: "Running" },
  { id: "ride", label: "Cycling" },
  { id: "swim", label: "Swimming" },
  { id: "trends", label: "Trends" },
] as const;
export type FitnessSection = (typeof SECTIONS)[number]["id"];

/** Everything that was on the desktop dashboard and sport tabs, one sub-heading at a time. */
export function FitnessView({
  section, nights, targets, readiness, upcoming, refreshKey, onAddCalendar,
}: {
  section: FitnessSection;
  nights: SleepNight[];
  targets: SleepTargets;
  readiness: Readiness | null;
  upcoming: Upcoming;
  refreshKey: number;
  onAddCalendar: () => void;
}) {
  switch (section) {
    case "readiness":
      return (
        <div className="ph-stack">
          <AlertsBar alerts={readiness?.alerts ?? []} />
          <ReadinessCard data={readiness} />
        </div>
      );
    case "sleep":
      return (
        <div className="ph-stack">
          <SleepCard nights={nights.slice(-30)}>
            <SleepTiming nights={nights} targets={targets} />
          </SleepCard>
        </div>
      );
    case "training":
      return <Training upcoming={upcoming} refreshKey={refreshKey} onAddCalendar={onAddCalendar} />;
    case "run":
    case "ride":
    case "swim":
      return <SportView key={section} sport={section} refreshKey={refreshKey} maxDays={365} />;
    case "trends":
      return (
        <div className="ph-stack">
          <TrendsRow nights={nights} refreshKey={refreshKey} />
        </div>
      );
  }
}

function Training({ upcoming, refreshKey, onAddCalendar }: { upcoming: Upcoming; refreshKey: number; onAddCalendar: () => void }) {
  const [keys, setKeys] = useState<CalEvent[]>([]);
  useEffect(() => {
    api.keySessions(21).then(setKeys).catch(() => setKeys([]));
  }, [refreshKey]);
  return (
    <div className="ph-stack">
      <GarminWorkoutsCard refreshKey={refreshKey} />
      <TrainingCalendar planned={upcoming.events} refreshKey={refreshKey} />
      <UpcomingCard events={upcoming.highlights ?? []} configured={upcoming.configured} onSetUp={onAddCalendar} />
      <KeySessionsCard events={keys} />
    </div>
  );
}
