/**
 * Export for coach on the phone: the same "coach-export-1" JSON as the desktop backend
 * (backend/app/coach_export.py; spec in docs/coach-export.md). The phone keeps only a trimmed
 * copy of Garmin's data, so this fetches the full payloads for the window straight from Garmin
 * (read-only), then builds the export. Keep the field mapping in step with the Python version.
 */
import { garminGet } from "./garmin";
import { userName, userProfile } from "./data";
import * as nz from "./normalize";
import { addDaysIso } from "./sport";

type Raw = Record<string, any>;
type Json = Record<string, any>;

export const SCHEMA_VERSION = "coach-export-1";
const TIMEZONE = "Africa/Johannesburg";
const OPTIONAL_BUDGET = 300_000;
const PARALLEL = 4;

const RUN = new Set(["running", "trail_running", "treadmill_running", "track_running", "street_running", "indoor_running", "virtual_run", "ultra_run"]);
const BIKE = new Set(["cycling", "indoor_cycling", "virtual_ride", "road_biking", "mountain_biking", "gravel_cycling", "cyclocross", "e_bike_fitness", "e_bike_mountain", "track_cycling"]);
const SWIM = new Set(["lap_swimming", "open_water_swimming", "swimming"]);
const STRENGTH = new Set(["strength_training"]);

// ------------------------------------------------------------------ helpers

const num = (v: unknown): number | null => {
  if (typeof v === "boolean" || v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown) => {
  const n = num(v);
  return n == null ? null : Math.round(n);
};
const r = (v: unknown, d: number) => {
  const n = num(v);
  return n == null ? null : Math.round(n * 10 ** d) / 10 ** d;
};
/** a measurement where 0 means "not recorded" */
const pos = (v: unknown, d = 0) => {
  const n = num(v);
  return !n ? null : d === 0 ? Math.round(n) : Math.round(n * 10 ** d) / 10 ** d;
};
const mmss = (s: number | null | undefined) => {
  if (!s || s <= 0) return null;
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const paceKm = (ms: unknown) => {
  const v = num(ms);
  return v && v > 0 ? mmss(1000 / v) : null;
};
const speedKmh = (ms: unknown) => {
  const v = num(ms);
  return v && v > 0 ? Math.round(v * 36) / 10 : null;
};
const hm = (local: unknown): string | null => {
  if (typeof local === "number") return new Date(local).toISOString().slice(11, 16); // epoch ms in local wall time
  if (typeof local === "string" && local.length >= 16) return local.slice(11, 16);
  return null;
};
const first = (d: Raw, ...keys: string[]) => {
  for (const k of keys) if (d?.[k] != null) return d[k];
  return null;
};
const entry = (raw: unknown): Raw => (Array.isArray(raw) ? raw.find((x) => x && typeof x === "object") ?? {} : raw && typeof raw === "object" ? (raw as Raw) : {});
const kg = (v: unknown) => {
  const n = num(v);
  return !n ? null : Math.round((n > 500 ? n / 1000 : n) * 10) / 10;
};

function clean(v: any): any {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === "object") {
    const out: Json = {};
    for (const [k, x] of Object.entries(v)) {
      const c = clean(x);
      if (c == null || c === "" || (Array.isArray(c) && !c.length) || (typeof c === "object" && !Array.isArray(c) && !Object.keys(c).length)) continue;
      out[k] = c;
    }
    return out;
  }
  return v;
}

function find(obj: any, key: string): any {
  if (Array.isArray(obj)) {
    for (const x of obj) {
      const h = find(x, key);
      if (h != null) return h;
    }
  } else if (obj && typeof obj === "object") {
    if (obj[key] != null) return obj[key];
    for (const x of Object.values(obj)) {
      const h = find(x, key);
      if (h != null) return h;
    }
  }
  return null;
}

function rows(raw: unknown): Raw[] {
  if (Array.isArray(raw)) return raw.filter((x) => x && typeof x === "object");
  if (raw && typeof raw === "object") {
    for (const k of ["entries", "values", "data", "dateWeightList"]) if (Array.isArray((raw as Raw)[k])) return (raw as Raw)[k];
    return [raw as Raw];
  }
  return [];
}

// ------------------------------------------------------------------ activities

const typeKey = (raw: Raw) => String(raw.activityType?.typeKey ?? "other");

function activity(raw: Raw): Json {
  const t = typeKey(raw);
  const dist = num(raw.distance);
  const rpe = num(raw.directWorkoutRpe);
  const out: Json = {
    id: raw.activityId,
    start_local: String(raw.startTimeLocal ?? "").slice(0, 16) || null,
    type: t,
    name: raw.activityName,
    distance_km: dist ? Math.round(dist / 10) / 100 : null,
    duration_s: pos(raw.duration),
    moving_s: pos(raw.movingDuration),
    elapsed_s: pos(raw.elapsedDuration),
    avg_hr_bpm: pos(raw.averageHR),
    max_hr_bpm: pos(raw.maxHR),
    hr_zone_s: null,
    aerobic_te: r(raw.aerobicTrainingEffect, 1),
    anaerobic_te: r(raw.anaerobicTrainingEffect, 1),
    te_label: raw.trainingEffectLabel,
    load: int(raw.activityTrainingLoad),
    calories: pos(raw.calories),
    body_battery_change: int(raw.differenceBodyBattery),
    sweat_loss_ml: pos(raw.waterEstimated),
    temp_min_c: int(raw.minTemperature),
    temp_max_c: int(raw.maxTemperature),
    rpe: rpe ? (rpe > 10 ? Math.round(rpe / 10) : Math.round(rpe)) : null,
    feel: int(raw.directWorkoutFeel),
    workout_name: first(raw, "workoutName", "workoutTitle"),
  };
  const zones = [1, 2, 3, 4, 5].map((i) => num(raw[`hrTimeInZone_${i}`]));
  if (zones.some(Boolean)) out.hr_zone_s = zones.map((z) => Math.round(z ?? 0));

  if (RUN.has(t)) {
    const stride = num(raw.avgStrideLength);
    Object.assign(out, {
      pace_min_km: paceKm(raw.averageSpeed),
      elev_gain_m: int(raw.elevationGain),
      elev_loss_m: int(raw.elevationLoss),
      cadence_spm: pos(first(raw, "averageRunningCadenceInStepsPerMinute", "averageRunCadence")),
      gct_ms: pos(raw.avgGroundContactTime),
      vo_cm: pos(raw.avgVerticalOscillation, 1),
      stride_m: stride ? Math.round(stride) / 100 : null,
      vertical_ratio_pct: pos(raw.avgVerticalRatio, 1),
      avg_power_w: pos(raw.avgPower),
    });
  } else if (BIKE.has(t)) {
    Object.assign(out, {
      speed_kmh: speedKmh(raw.averageSpeed),
      avg_power_w: pos(raw.avgPower),
      max_power_w: pos(raw.maxPower),
      np_w: pos(raw.normPower),
      max_20min_w: pos(raw.max20MinPower),
      cadence_rpm: pos(raw.averageBikingCadenceInRevPerMinute),
      elev_gain_m: int(raw.elevationGain),
    });
  } else if (SWIM.has(t)) {
    const moving = num(raw.movingDuration) || num(raw.duration);
    const pool = num(raw.poolLength);
    Object.assign(out, {
      pool_m: pool ? Math.round((pool > 100 ? pool / 100 : pool) * 10) / 10 : null,
      pace_min_100m: dist && moving ? mmss(moving / (dist / 100)) : null,
      swolf: pos(raw.averageSwolf),
      active_lengths: pos(raw.activeLengths),
      strokes: pos(raw.totalNumberOfStrokes),
      stroke_rate_spm: pos(raw.averageSwimCadenceInStrokesPerMinute),
    });
  } else if (STRENGTH.has(t)) {
    Object.assign(out, {
      total_sets: pos(raw.totalSets),
      total_reps: pos(raw.totalReps),
      exercises: ((raw.summarizedExerciseSets as Raw[]) ?? []).filter((s) => s && typeof s === "object").map((s) =>
        clean({ category: s.category, sets: pos(s.sets), reps: pos(s.reps), max_weight_kg: kg(first(s, "maxWeight", "weight")) })),
    });
  }
  const powerZones = [1, 2, 3, 4, 5].map((i) => num(raw[`powerTimeInZone_${i}`]));
  Object.assign(out, {
    perf_condition_start: int(first(raw, "firstPerformanceCondition", "beginPerformanceCondition")),
    perf_condition_end: int(first(raw, "lastPerformanceCondition", "endPerformanceCondition")),
    stamina_start_pct: int(raw.beginPotentialStamina),
    stamina_end_pct: int(raw.endPotentialStamina),
    recovery_time_h: raw.recoveryTime ? r((num(raw.recoveryTime) ?? 0) / 60, 1) : null,
    resp_rate_avg: pos(raw.avgRespirationRate, 1),
    resp_rate_max: pos(raw.maxRespirationRate, 1),
    vo2max_after: pos(raw.vO2MaxValue, 1),
    power_zone_s: BIKE.has(t) && powerZones.some(Boolean) ? powerZones.map((z) => Math.round(z ?? 0)) : null,
    device: first(raw, "deviceName", "productDisplayName"),
    notes: raw.description,
  });
  return out;
}

function lapRunBike(lap: Raw, n: number, bike: boolean): Json {
  const stride = num(lap.strideLength);
  const out: Json = {
    n: int(lap.lapIndex) || n,
    type: lap.intensityType,
    step: first(lap, "wktStepName", "workoutStepName") ?? (lap.wktStepIndex != null ? `step ${lap.wktStepIndex}` : null),
    distance_m: pos(lap.distance),
    duration_s: pos(lap.duration),
    moving_s: pos(lap.movingDuration),
    avg_hr_bpm: pos(lap.averageHR),
    max_hr_bpm: pos(lap.maxHR),
    elev_gain_m: int(lap.elevationGain),
    elev_loss_m: int(lap.elevationLoss),
    avg_power_w: pos(lap.averagePower),
    np_w: pos(lap.normalizedPower),
    max_power_w: pos(lap.maxPower),
  };
  if (bike) Object.assign(out, { speed_kmh: speedKmh(lap.averageSpeed), cadence_rpm: pos(lap.averageBikeCadence) });
  else Object.assign(out, {
    pace_min_km: paceKm(lap.averageSpeed),
    cadence_spm: pos(lap.averageRunCadence),
    gct_ms: pos(lap.groundContactTime),
    vo_cm: pos(lap.verticalOscillation, 1),
    stride_m: stride ? Math.round(stride) / 100 : null,
    vertical_ratio_pct: pos(lap.verticalRatio, 1),
  });
  return out;
}

const STROKE: Record<string, string> = { FREESTYLE: "F", BACKSTROKE: "K", BREASTSTROKE: "B", BUTTERFLY: "Y", DRILL: "D", MIXED: "M", IM: "M", INDIVIDUAL_MEDLEY: "M" };

function lapSwim(lap: Raw, n: number): Json {
  const dist = num(lap.distance) ?? 0, secs = num(lap.duration) ?? 0;
  if (!dist) return { rest_s: Math.round(secs) };
  const lengths = ((lap.lengthDTOs as Raw[]) ?? []).filter((l) => l && typeof l === "object").map((l) => {
    const s = String(l.swimStroke ?? "");
    return [r(l.duration, 1), int(l.totalNumberOfStrokes), int(l.averageHR), STROKE[s] ?? (s.slice(0, 1) || null)];
  });
  const moving = num(lap.movingDuration) || secs;
  return {
    n: int(lap.lapIndex) || n,
    stroke: first(lap, "swimStroke", "strokeType"),
    distance_m: pos(dist),
    duration_s: pos(secs),
    pace_min_100m: moving ? mmss(moving / (dist / 100)) : null,
    avg_hr_bpm: pos(lap.averageHR),
    max_hr_bpm: pos(lap.maxHR),
    swolf: pos(first(lap, "averageSWOLF", "averageSwolf")),
    strokes_per_length: pos(lap.averageStrokes, 1),
    stroke_rate_spm: pos(lap.averageSwimCadence),
    lengths,
  };
}

function laps(splits: unknown, t: string): Json[] {
  const list = (splits as Raw)?.lapDTOs;
  if (!Array.isArray(list)) return [];
  return list.flatMap((lap: Raw, i: number) =>
    !lap || typeof lap !== "object" ? [] : SWIM.has(t) ? [lapSwim(lap, i + 1)] : num(lap.duration) ? [lapRunBike(lap, i + 1, BIKE.has(t))] : []);
}

// ------------------------------------------------------------------ daily wellness

function daily(day: string, sleep: any, hrv: any, stats: any, ready: any, weight: any): Json {
  const out: Json = { date: day };
  const hs = hrv?.hrvSummary ?? {};
  const base = hs.baseline ?? {};
  Object.assign(out, {
    hrv_ms: pos(hs.lastNightAvg),
    hrv_7d_ms: pos(hs.weeklyAvg),
    hrv_status: hs.status,
    hrv_baseline_ms: base.balancedLow && base.balancedUpper ? [int(base.balancedLow), int(base.balancedUpper)] : null,
  });
  const dto = sleep?.dailySleepDTO ?? {};
  const secs = num(dto.sleepTimeSeconds);
  const h = (k: string) => (num(dto[k]) ? Math.round((num(dto[k])! / 3600) * 100) / 100 : null);
  if (secs) Object.assign(out, {
    sleep_h: Math.round((secs / 3600) * 100) / 100,
    sleep_score: int(dto.sleepScores?.overall?.value),
    bed_local: hm(dto.sleepStartTimestampLocal),
    wake_local: hm(dto.sleepEndTimestampLocal),
    deep_h: h("deepSleepSeconds"), rem_h: h("remSleepSeconds"), light_h: h("lightSleepSeconds"), awake_h: h("awakeSleepSeconds"),
    resp_rate: pos(dto.averageRespirationValue, 1),
    sleep_stress_avg: pos(dto.avgSleepStress, 1),
    sleep_hr_avg_bpm: pos(first(dto, "avgHeartRate", "averageHeartRate")),
    spo2_avg: pos(dto.averageSpO2Value, 1),
    spo2_low: pos(dto.lowestSpO2Value),
  });
  const st = stats && typeof stats === "object" ? stats : {};
  const mod = num(st.moderateIntensityMinutes), vig = num(st.vigorousIntensityMinutes);
  const stressMin: Json = {};
  for (const [k, f] of [["rest", "restStressDuration"], ["low", "lowStressDuration"], ["medium", "mediumStressDuration"], ["high", "highStressDuration"]]) {
    stressMin[k] = Math.round((num(st[f]) ?? 0) / 60);
  }
  Object.assign(out, {
    rhr_bpm: pos(st.restingHeartRate) ?? pos(sleep?.restingHeartRate),
    bb_high: int(st.bodyBatteryHighestValue), bb_low: int(st.bodyBatteryLowestValue),
    bb_charged: int(st.bodyBatteryChargedValue), bb_drained: int(st.bodyBatteryDrainedValue),
    stress_avg: pos(st.averageStressLevel), stress_max: pos(st.maxStressLevel),
    stress_minutes: Object.values(stressMin).some(Boolean) ? stressMin : null,
    steps: pos(st.totalSteps),
    kcal_total: pos(st.totalKilocalories), kcal_active: pos(st.activeKilocalories),
    intensity_min: mod || vig ? Math.round((mod ?? 0) + 2 * (vig ?? 0)) : null,
    floors_up: pos(st.floorsAscended),
    resp_waking_avg: pos(st.avgWakingRespirationValue, 1),
  });
  if (out.spo2_avg == null) {
    out.spo2_avg = pos(first(st, "averageSpo2", "averageSpO2"), 1);
    out.spo2_low = pos(first(st, "lowestSpo2", "lowestSpO2"));
  }
  const entries = (Array.isArray(ready) ? ready : [ready]).filter((e) => e && typeof e === "object" && e.score != null);
  if (entries.length) {
    const e = entries.reduce((a: Raw, b: Raw) => (String(b.timestamp ?? b.timestampLocal ?? "") < String(a.timestamp ?? a.timestampLocal ?? "") ? b : a));
    const factors: Json = {};
    for (const [name, vk, pk] of [["sleep", "sleepScore", "sleepScoreFactorPercent"], ["recovery_time", "recoveryTime", "recoveryTimeFactorPercent"],
      ["acute_load", "acuteLoad", "acwrFactorPercent"], ["hrv", "hrvWeeklyAverage", "hrvFactorPercent"],
      ["stress_history", "stressHistoryFactorFeedback", "stressHistoryFactorPercent"], ["sleep_history", "sleepHistoryFactorFeedback", "sleepHistoryFactorPercent"]]) {
      const f = clean({ value: e[vk], pct: int(e[pk]) });
      if (Object.keys(f).length) factors[name] = f;
    }
    Object.assign(out, { readiness: int(e.score), readiness_level: e.level, readiness_factors: factors });
  }
  if (weight != null) out.weight_kg = kg(entry(weight).weight);
  const c = clean(out);
  return Object.keys(c).length > 1 ? c : { date: day, no_data: true };
}

const hrvReadings = (hrv: any) => {
  const out = ((hrv?.hrvReadings as Raw[]) ?? []).filter((x) => x?.hrvValue).map((x) => [hm(x.readingTimeLocal), int(x.hrvValue)]);
  return out.length ? out : null;
};

// ------------------------------------------------------------------ raw data, fetched for the window

interface RawData {
  start: string;
  end: string;
  activities: Raw[];
  splits: Record<string, unknown>;
  days: Record<string, { sleep: any; hrv: any; stats: any; ready: any; status: any }>;
  vo2: [string, Raw][]; // [date, maxmetrics entry], oldest first, from before the window too
  racepred: Raw[];
  weight: Raw[];
  lt: unknown;
  ftp: unknown;
  shoes: ReturnType<typeof nz.shoes> | null;
  profile: Raw | null;
  hrzones: unknown;
  endurance: unknown;
  hill: unknown;
}

async function pool<T>(items: T[], fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

const opt = <T>(p: Promise<T>) => p.catch(() => null);

/** Everything the export needs, straight from Garmin. onProgress(done, total). */
async function fetchRaw(days: number, end: string, onProgress: (done: number, total: number) => void): Promise<RawData> {
  const start = addDaysIso(end, -(days - 1));
  const name = await userName();
  const dates = Array.from({ length: days }, (_, i) => addDaysIso(start, i));

  const activities: Raw[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await garminGet<Raw[]>("/activitylist-service/activities/search/activities", {
      startDate: start, endDate: end, start: String(offset), limit: "100",
    });
    if (!Array.isArray(page) || !page.length) break;
    activities.push(...page);
    if (page.length < 100) break;
  }
  const withLaps = activities.filter((a) => RUN.has(typeKey(a)) || BIKE.has(typeKey(a)) || SWIM.has(typeKey(a)));
  const total = 1 + withLaps.length + dates.length + 1;
  let done = 1;
  const tick = () => onProgress(++done, total);
  onProgress(done, total);

  const splits: Record<string, unknown> = {};
  const dayData: RawData["days"] = {};
  const get = (path: string, params?: Record<string, string>) => opt(garminGet<any>(path, params));
  const jobs: (() => Promise<void>)[] = [
    ...withLaps.map((a) => async () => {
      splits[String(a.activityId)] = await get(`/activity-service/activity/${a.activityId}/splits`);
      tick();
    }),
    ...dates.map((day) => async () => {
      const [sleep, hrv, stats, ready, status] = await Promise.all([
        get(`/wellness-service/wellness/dailySleepData/${name}`, { date: day, nonSleepBufferMinutes: "60" }),
        get(`/hrv-service/hrv/${day}`),
        get(`/usersummary-service/usersummary/daily/${name}`, { calendarDate: day }),
        get(`/metrics-service/metrics/trainingreadiness/${day}`),
        get(`/metrics-service/metrics/trainingstatus/aggregated/${day}`),
      ]);
      dayData[day] = { sleep, hrv, stats, ready, status };
      tick();
    }),
  ];

  const before = addDaysIso(start, -60);
  let extras: Omit<RawData, "start" | "end" | "activities" | "splits" | "days"> | null = null;
  jobs.push(async () => {
    const profileNo = (await opt(userProfile()))?.profileId;
    const [vo2raw, racepred, weight, lt, ftp, profile, hrzones, endurance, hill, gear] = await Promise.all([
      get(`/metrics-service/metrics/maxmet/daily/${before}/${end}`),
      get(`/metrics-service/metrics/racepredictions/daily/${name}`, { fromCalendarDate: before, toCalendarDate: end }),
      get("/weight-service/weight/dateRange", { startDate: addDaysIso(start, -120), endDate: end }),
      get("/biometric-service/biometric/latestLactateThreshold"),
      get("/biometric-service/biometric/latestFunctionalThresholdPower/CYCLING"),
      get("/userprofile-service/userprofile/user-settings"),
      get("/biometric-service/heartRateZones"),
      get("/metrics-service/metrics/endurancescore/stats", { startDate: addDaysIso(end, -120), endDate: end, aggregation: "weekly" }),
      get("/metrics-service/metrics/hillscore/stats", { startDate: addDaysIso(end, -120), endDate: end, aggregation: "daily" }),
      profileNo ? get("/gear-service/gear/filterGear", { userProfilePk: String(profileNo) }) : Promise.resolve(null),
    ]);
    const stats: Record<string, Raw> = {};
    for (const g of Array.isArray(gear) ? gear : []) {
      if (g?.uuid && String(g.gearTypeName ?? "").toLowerCase().includes("shoe")) stats[g.uuid] = (await get(`/gear-service/gear/stats/${g.uuid}`)) ?? {};
    }
    const vo2: [string, Raw][] = rows(vo2raw)
      .map((e): [string, Raw] => [String(e.generic?.calendarDate ?? e.cycling?.calendarDate ?? "").slice(0, 10), e])
      .filter(([d]) => d)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    const user = profile?.userData ?? {};
    extras = {
      vo2,
      racepred: rows(racepred),
      weight: rows(weight),
      lt, ftp,
      shoes: gear ? nz.shoes(gear, stats) : null,
      // only what the export uses: never the email or anything else from the profile
      profile: { birthDate: user.birthDate, height: user.height, weight: user.weight, lactateThresholdHeartRate: user.lactateThresholdHeartRate },
      hrzones, endurance, hill,
    };
    tick();
  });
  await pool(jobs, (job) => job());
  return { start, end, activities, splits, days: dayData, ...(extras ?? { vo2: [], racepred: [], weight: [], lt: null, ftp: null, shoes: null, profile: null, hrzones: null, endurance: null, hill: null }) };
}

// ------------------------------------------------------------------ fitness

/** latest, baseline (last value before the window) and each change inside it */
function history(values: [string, unknown][], start: string): Json | null {
  let baseline: unknown = null;
  const hist: [string, unknown][] = [];
  let last: unknown = null;
  for (const [d, v] of values) {
    if (v == null) continue;
    if (d < start) {
      baseline = v;
      last = v;
      continue;
    }
    if (v !== last) {
      hist.push([d, v]);
      last = v;
    }
  }
  const latest = hist.length ? hist[hist.length - 1][1] : baseline;
  if (latest == null) return null;
  return clean({ latest, baseline, history: hist });
}

function trainingStatus(raw: any): Json | null {
  if (!raw || typeof raw !== "object") return null;
  const acute = find(raw, "acuteTrainingLoadDTO") ?? {};
  const phrase = find(raw, "trainingStatusFeedbackPhrase");
  const heat = find(raw, "heatAltitudeAcclimationDTO") ?? {};
  const out = clean({
    training_status: typeof phrase === "string" ? phrase.replace(/_\d+$/, "") : null,
    acute_load: int(first(acute, "dailyTrainingLoadAcute", "acuteTrainingLoad")),
    chronic_load: int(first(acute, "dailyTrainingLoadChronic", "chronicTrainingLoad")),
    acwr: r(first(acute, "dailyAcuteChronicWorkloadRatio", "acwr"), 2),
    acwr_status: acute.acwrStatus,
    heat_acclimation_pct: int(heat.heatAcclimationPercentage),
    altitude_acclimation: int(heat.altitudeAcclimation) || null,
  });
  return Object.keys(out).length ? out : null;
}

function loadFocus(raw: any): Json | null {
  const m = find(raw, "metricsTrainingLoadBalanceDTOMap");
  const d = m && typeof m === "object" ? (Object.values(m).find((v) => v && typeof v === "object") as Raw | undefined) : undefined;
  if (!d) return null;
  const pair = (lo: string, hi: string) => (d[lo] != null && d[hi] != null ? [int(d[lo]), int(d[hi])] : null);
  const out = clean({
    low_aerobic: int(d.monthlyLoadAerobicLow), high_aerobic: int(d.monthlyLoadAerobicHigh), anaerobic: int(d.monthlyLoadAnaerobic),
    target_low_aerobic: pair("monthlyLoadAerobicLowTargetMin", "monthlyLoadAerobicLowTargetMax"),
    target_high_aerobic: pair("monthlyLoadAerobicHighTargetMin", "monthlyLoadAerobicHighTargetMax"),
    target_anaerobic: pair("monthlyLoadAnaerobicTargetMin", "monthlyLoadAnaerobicTargetMax"),
    feedback: d.trainingBalanceFeedbackPhrase,
  });
  return Object.keys(out).length ? out : null;
}

function scoreHistory(raw: unknown, key: string, start: string): Json | null {
  const found: Record<string, number> = {};
  const walk = (obj: any, dateKey: string | null) => {
    if (Array.isArray(obj)) obj.forEach((x) => walk(x, null));
    else if (obj && typeof obj === "object") {
      const d = obj.calendarDate ?? dateKey;
      const v = int(first(obj, key, "groupAverage"));
      if (d && v) found[String(d).slice(0, 10)] = v;
      for (const [k, x] of Object.entries(obj)) walk(x, /^\d{4}-\d{2}-\d{2}$/.test(k) ? k : null);
    }
  };
  walk(raw, null);
  const ordered = Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1));
  const latest = ordered.length ? ordered[ordered.length - 1][1] : int(find(raw, key));
  const out = clean({ latest, history: ordered.filter(([d]) => d >= start) });
  return Object.keys(out).length ? out : null;
}

function fitness(x: RawData, missing: string[]): Json {
  const { start } = x;
  const vo2 = (which: "generic" | "cycling") => history(x.vo2.map(([d, e]) => [d, r(e[which]?.vo2MaxPreciseValue ?? e[which]?.vo2MaxValue, 1)]), start);
  const out: Json = { vo2max_run: vo2("generic"), vo2max_bike: vo2("cycling") };

  const lt = nz.lactateThreshold(x.end, x.lt);
  if (lt?.hr) out.lt_hr_bpm = { latest: lt.hr };
  if (lt?.pace_s_km) out.lt_pace_min_km = { latest: mmss(lt.pace_s_km) };
  const ftp = nz.cyclingFtp(x.end, x.ftp);
  if (ftp) out.ftp_w = { latest: ftp.ftp };
  out.weight_kg = history(nz.weights({ dateWeightList: x.weight }).map((w): [string, unknown] => [w.date, w.kg]), start);

  const preds = nz.racePredictions(x.racepred);
  const last = preds[preds.length - 1];
  if (last) {
    const base = preds.filter((p) => p.date < start).pop();
    const hist: [string, number][] = [];
    let prev = base?.["5k"] ?? null;
    for (const p of preds.filter((p) => p.date >= start)) {
      if (p["5k"] && p["5k"] !== prev) {
        hist.push([p.date, Math.round(p["5k"])]);
        prev = p["5k"];
      }
    }
    out.race_pred_s = clean({
      latest: Object.fromEntries((["5k", "10k", "half", "marathon"] as const).filter((k) => last[k]).map((k) => [k, Math.round(last[k]!)])),
      history_5k: hist,
    });
  }
  if (x.shoes) out.gear = x.shoes.filter((s) => !s.retired).map((s) => clean({ name: s.name, total_km: Math.round(s.km), max_km: s.max_km }));

  const dailyLoad = Object.entries(x.days).sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([d, v]) => {
      const t = trainingStatus(v.status);
      return t ? [[d, t]] : [];
    });
  out.daily_load = dailyLoad;
  const latestStatus = Object.entries(x.days).sort(([a], [b]) => (a < b ? 1 : -1)).map(([, v]) => v.status).find((s) => s && typeof s === "object" && Object.keys(s).length);
  if (latestStatus) {
    out.load_focus_4wk = loadFocus(latestStatus);
    const trend = find(latestStatus, "fitnessTrend");
    out.vo2max_trend = trend == null ? null : ({ 1: "declining", 2: "steady", 3: "improving" } as Record<number, string>)[trend] ?? trend;
  }
  for (const f of ["training_status", "acute_load", "acwr"]) if (!dailyLoad.some(([, v]) => f in (v as Json))) missing.push(f);
  if (!out.load_focus_4wk) missing.push("load_focus_4wk");
  out.endurance_score = x.endurance ? scoreHistory(x.endurance, "overallScore", start) : null;
  out.hill_score = x.hill ? scoreHistory(x.hill, "overallScore", start) : null;
  if (!out.endurance_score) missing.push("endurance_score");
  if (!out.hill_score) missing.push("hill_score");

  const readies = Object.entries(x.days).sort(([a], [b]) => (a < b ? 1 : -1))
    .flatMap(([, v]) => (Array.isArray(v.ready) ? v.ready : [v.ready])).filter((e) => e && typeof e === "object" && e.recoveryTime != null);
  if (readies.length) out.recovery_time_h = Math.round((num(readies[0].recoveryTime)! / 60) * 10) / 10;
  else missing.push("recovery_time_h");
  return clean(out);
}

function athlete(x: RawData): Json {
  const user = x.profile ?? {};
  const zones = rows(x.hrzones).find((z) => ["DEFAULT", "RUNNING"].includes(String(z.sport ?? "DEFAULT").toUpperCase()));
  const lt = nz.lactateThreshold(x.end, x.lt);
  const ftp = nz.cyclingFtp(x.end, x.ftp);
  const out: Json = {
    birth_date: String(user.birthDate ?? "").slice(0, 10) || null,
    height_cm: pos(user.height),
    hr_max: zones ? pos(zones.maxHeartRateUsed) : null,
    lthr: lt?.hr ?? pos(user.lactateThresholdHeartRate) ?? (zones ? pos(zones.lactateThresholdHeartRateUsed) : null),
    ftp_w: ftp?.ftp ?? null,
    hr_zones: zones && [1, 2, 3, 4, 5].every((i) => zones[`zone${i}Floor`]) ? [1, 2, 3, 4, 5].map((i) => int(zones[`zone${i}Floor`])) : null,
  };
  const w = nz.weights({ dateWeightList: x.weight }).filter((w) => w.date <= x.end).pop();
  if (w) out.weight_kg = w.kg;
  else if (kg(user.weight)) Object.assign(out, { weight_kg: kg(user.weight), weight_source: "profile" });
  return clean(out);
}

// ------------------------------------------------------------------ assemble

/** 1-space indent, with short arrays of plain values (lengths, zones, date pairs) on one line. */
export function compact(obj: unknown): string {
  const text = JSON.stringify(obj, null, 1);
  const scalar = String.raw`(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|"[^"\n]*"|true|false|null)`;
  const re = new RegExp(String.raw`\[\n\s*(` + scalar + String.raw`(?:,\n\s*` + scalar + String.raw`)*)\n\s*\]`, "g");
  return text.replace(re, (_, inner: string) => "[" + inner.replace(/,\n\s*/g, ", ") + "]");
}

function localNow(): { date: string; stamp: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, stamp: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` };
}

/** Fetch from Garmin and build the export text (no ```json fence). */
export async function buildCoachExport(days: number, syncedUntil: string | null, onProgress: (done: number, total: number) => void): Promise<string> {
  const now = localNow();
  const x = await fetchRaw(days, now.date, onProgress);
  const missing: string[] = [];

  const seen = new Set<string>();
  const acts: Json[] = [];
  for (const raw of [...x.activities].sort((a, b) => String(a.startTimeLocal ?? "").localeCompare(String(b.startTimeLocal ?? "")))) {
    const key = `${String(raw.startTimeLocal ?? "").slice(0, 16)}|${typeKey(raw)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const a = activity(raw);
    if (RUN.has(a.type) || BIKE.has(a.type) || SWIM.has(a.type)) {
      const l = laps(x.splits[String(raw.activityId)], a.type);
      if (l.length) a.laps = l;
      else a.laps_missing = true;
    }
    acts.push(clean(a));
  }

  const weightByDay = Object.fromEntries(x.weight.map((w) => [String(w.calendarDate ?? "").slice(0, 10), w]));
  const dailyRows = Array.from({ length: days }, (_, i) => {
    const day = addDaysIso(x.start, i);
    const d = x.days[day] ?? { sleep: null, hrv: null, stats: null, ready: null };
    return daily(day, d.sleep, d.hrv, d.stats, d.ready, weightByDay[day]);
  });

  const ath = athlete(x);
  for (const f of ["birth_date", "height_cm", "hr_max", "hr_zones"]) if (!(f in ath)) missing.push(`athlete.${f}`);
  const out: Json = {
    export: clean({
      schema_version: SCHEMA_VERSION,
      generated_at: now.stamp,
      timezone: TIMEZONE,
      window_start: x.start,
      window_end: x.end,
      days,
      activities_synced_until: syncedUntil,
      source: "phone app (fetched from Garmin at export time)",
    }),
    athlete: ath,
    fitness: fitness(x, missing),
    daily: dailyRows,
    activities: acts,
  };
  if (missing.length) out.export.not_available = [...new Set(missing)].sort();

  // optional overnight HRV readings, only while the export stays comfortably small
  const readings = Object.fromEntries(Object.entries(x.days).flatMap(([d, v]) => {
    const rr = hrvReadings(v.hrv);
    return rr ? [[d, rr]] : [];
  }));
  for (const row of dailyRows) if (readings[row.date]) row.sleep_hrv_readings = readings[row.date];
  if (new Blob([compact(out)]).size > OPTIONAL_BUDGET) for (const row of dailyRows) delete row.sleep_hrv_readings;
  return compact(out);
}
