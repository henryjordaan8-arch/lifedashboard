"""Export for coach: the last N days as one compact JSON text for an AI coach.

Built from the raw Garmin payloads in the store (read-only; never syncs). Field names,
units and rounding follow docs/coach-export.md (the spec) ("coach-export-1"):

- `_m` / `_km` distance, `_s` seconds, `_bpm`, `_w`, `pace_min_km` / `pace_min_100m` as "m:ss"
- nulls, zeros-because-missing and empty containers are left out
- no secrets, email or GPS: only the fields named here are copied out of a payload
"""

from __future__ import annotations

import json
import math
import re
from datetime import date, datetime, timedelta
from typing import Any, Callable
from zoneinfo import ZoneInfo

from . import normalize as nz
from .store import Store

SCHEMA_VERSION = "coach-export-1"
TIMEZONE = "Africa/Johannesburg"
SIZE_BUDGET = 400_000  # bytes: about what pastes into a chat in one go
OPTIONAL_BUDGET = 300_000  # overnight HRV readings only go in while the export stays under this

RUN = {"running", "trail_running", "treadmill_running", "track_running", "street_running", "indoor_running",
       "virtual_run", "ultra_run"}
BIKE = {"cycling", "indoor_cycling", "virtual_ride", "road_biking", "mountain_biking", "gravel_cycling",
        "cyclocross", "e_bike_fitness", "e_bike_mountain", "track_cycling"}
SWIM = {"lap_swimming", "open_water_swimming", "swimming"}
STRENGTH = {"strength_training"}

Json = dict[str, Any]


# ------------------------------------------------------------------ helpers

def _num(v: Any) -> float | None:
    if isinstance(v, bool) or v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f else None  # NaN


def _round(f: float, digits: int = 0) -> float:
    """Halves round up (2.5 -> 3), like the phone app's Math.round; Python's round() would give 2."""
    k = 10 ** digits
    return math.floor(f * k + 0.5) / k


def _int(v: Any) -> int | None:
    f = _num(v)
    return None if f is None else int(_round(f))


def _r(v: Any, digits: int) -> float | None:
    f = _num(v)
    return None if f is None else _round(f, digits)


def _pos(v: Any, digits: int = 0) -> float | int | None:
    """A measurement where 0 means 'not recorded'."""
    f = _num(v)
    if not f:
        return None
    return int(_round(f)) if digits == 0 else _round(f, digits)


def _mmss(seconds: float | None) -> str | None:
    if not seconds or seconds <= 0:
        return None
    s = int(_round(seconds))
    return f"{s // 60}:{s % 60:02d}"


def _pace_km(speed_ms: Any) -> str | None:
    v = _num(speed_ms)
    return _mmss(1000 / v) if v and v > 0 else None


def _speed_kmh(speed_ms: Any) -> float | None:
    v = _num(speed_ms)
    return _round(v * 3.6, 1) if v and v > 0 else None


def _hm(local: Any) -> str | None:
    """'HH:MM' from Garmin's local timestamp (epoch ms shifted to local wall time, or ISO text)."""
    if isinstance(local, (int, float)) and not isinstance(local, bool):
        return datetime.utcfromtimestamp(local / 1000).strftime("%H:%M")
    if isinstance(local, str) and len(local) >= 16:
        return local[11:16]
    return None


def _clean(value: Any) -> Any:
    """Drop None, empty strings, empty dicts and empty lists, recursively."""
    if isinstance(value, dict):
        out = {k: _clean(v) for k, v in value.items()}
        return {k: v for k, v in out.items() if v is not None and v != "" and v != {} and v != []}
    if isinstance(value, list):
        return [_clean(v) for v in value]
    return value


def _first(d: dict, *keys: str) -> Any:
    for k in keys:
        if d.get(k) is not None:
            return d[k]
    return None


def _entry(raw: Any) -> dict:
    """Garmin sometimes wraps a single object in a list."""
    if isinstance(raw, list):
        return next((x for x in raw if isinstance(x, dict)), {})
    return raw if isinstance(raw, dict) else {}


def _find(obj: Any, key: str) -> Any:
    """First value stored under `key` anywhere in a nested payload (training status nests by device id)."""
    if isinstance(obj, dict):
        if key in obj and obj[key] is not None:
            return obj[key]
        for v in obj.values():
            hit = _find(v, key)
            if hit is not None:
                return hit
    elif isinstance(obj, list):
        for v in obj:
            hit = _find(v, key)
            if hit is not None:
                return hit
    return None


def _kg(grams_or_kg: Any) -> float | None:
    v = _num(grams_or_kg)
    if not v:
        return None
    return _round(v / 1000 if v > 500 else v, 1)  # Garmin stores body weight in grams


# ------------------------------------------------------------------ activities

def _type_key(raw: dict) -> str:
    return str((raw.get("activityType") or {}).get("typeKey") or "other")


def _swim_pool_m(raw: dict) -> float | None:
    v = _num(raw.get("poolLength"))
    if not v:
        return None
    return _round(v / 100 if v > 100 else v, 1)  # usually centimetres


def _activity(raw: dict) -> Json:
    t = _type_key(raw)
    dist = _num(raw.get("distance"))
    rpe = _num(raw.get("directWorkoutRpe"))
    out: Json = {
        "id": raw.get("activityId"),
        "start_local": str(raw.get("startTimeLocal") or "")[:16] or None,
        "type": t,
        "name": raw.get("activityName"),
        "distance_km": _round(dist / 1000, 2) if dist else None,
        "duration_s": _pos(raw.get("duration")),
        "moving_s": _pos(raw.get("movingDuration")),
        "elapsed_s": _pos(raw.get("elapsedDuration")),
        "avg_hr_bpm": _pos(raw.get("averageHR")),
        "max_hr_bpm": _pos(raw.get("maxHR")),
        "hr_zone_s": None,
        "aerobic_te": _r(raw.get("aerobicTrainingEffect"), 1),
        "anaerobic_te": _r(raw.get("anaerobicTrainingEffect"), 1),
        "te_label": raw.get("trainingEffectLabel"),
        "load": _int(raw.get("activityTrainingLoad")),
        "calories": _pos(raw.get("calories")),
        "body_battery_change": _int(raw.get("differenceBodyBattery")),
        "sweat_loss_ml": _pos(raw.get("waterEstimated")),
        "temp_min_c": _int(raw.get("minTemperature")),
        "temp_max_c": _int(raw.get("maxTemperature")),
        "rpe": (int(_round(rpe / 10)) if rpe > 10 else int(rpe)) if rpe else None,  # watch stores 10-100
        "feel": _int(raw.get("directWorkoutFeel")),
        "workout_name": _first(raw, "workoutName", "workoutTitle"),
    }
    zones = [_num(raw.get(f"hrTimeInZone_{i}")) for i in range(1, 6)]
    if any(zones):
        out["hr_zone_s"] = [int(_round(z or 0)) for z in zones]

    if t in RUN:
        stride = _num(raw.get("avgStrideLength"))
        out.update({
            "pace_min_km": _pace_km(raw.get("averageSpeed")),
            "elev_gain_m": _int(raw.get("elevationGain")),
            "elev_loss_m": _int(raw.get("elevationLoss")),
            "cadence_spm": _pos(_first(raw, "averageRunningCadenceInStepsPerMinute", "averageRunCadence")),
            "gct_ms": _pos(raw.get("avgGroundContactTime")),
            "vo_cm": _pos(raw.get("avgVerticalOscillation"), 1),
            "stride_m": _round(stride / 100, 2) if stride else None,
            "vertical_ratio_pct": _pos(raw.get("avgVerticalRatio"), 1),
            "avg_power_w": _pos(raw.get("avgPower")),
        })
    elif t in BIKE:
        out.update({
            "speed_kmh": _speed_kmh(raw.get("averageSpeed")),
            "avg_power_w": _pos(raw.get("avgPower")),
            "max_power_w": _pos(raw.get("maxPower")),
            "np_w": _pos(raw.get("normPower")),
            "max_20min_w": _pos(raw.get("max20MinPower")),
            "cadence_rpm": _pos(raw.get("averageBikingCadenceInRevPerMinute")),
            "elev_gain_m": _int(raw.get("elevationGain")),
        })
    elif t in SWIM:
        moving = _num(raw.get("movingDuration")) or _num(raw.get("duration"))
        out.update({
            "pool_m": _swim_pool_m(raw),
            "pace_min_100m": _mmss(moving / (dist / 100)) if dist and moving else None,
            "swolf": _pos(raw.get("averageSwolf")),
            "active_lengths": _pos(raw.get("activeLengths")),
            "strokes": _pos(raw.get("totalNumberOfStrokes")),
            "stroke_rate_spm": _pos(raw.get("averageSwimCadenceInStrokesPerMinute")),
        })
    elif t in STRENGTH:
        sets = raw.get("summarizedExerciseSets") or []
        out.update({
            "total_sets": _pos(raw.get("totalSets")),
            "total_reps": _pos(raw.get("totalReps")),
            "exercises": [
                _clean({
                    "category": s.get("category"),
                    "sets": _pos(s.get("sets")),
                    "reps": _pos(s.get("reps")),
                    "max_weight_kg": _kg(_first(s, "maxWeight", "weight")),
                })
                for s in sets if isinstance(s, dict)
            ],
        })

    # status fields, where Garmin stored them
    power_zones = [_num(raw.get(f"powerTimeInZone_{i}")) for i in range(1, 6)]
    out.update({
        "perf_condition_start": _int(_first(raw, "firstPerformanceCondition", "beginPerformanceCondition")),
        "perf_condition_end": _int(_first(raw, "lastPerformanceCondition", "endPerformanceCondition")),
        "stamina_start_pct": _int(raw.get("beginPotentialStamina")),
        "stamina_end_pct": _int(raw.get("endPotentialStamina")),
        "recovery_time_h": _r((_num(raw.get("recoveryTime")) or 0) / 60, 1) if raw.get("recoveryTime") else None,
        "resp_rate_avg": _pos(raw.get("avgRespirationRate"), 1),
        "resp_rate_max": _pos(raw.get("maxRespirationRate"), 1),
        "vo2max_after": _pos(raw.get("vO2MaxValue"), 1),
        "power_zone_s": [int(_round(z or 0)) for z in power_zones] if t in BIKE and any(power_zones) else None,
        "device": _first(raw, "deviceName", "productDisplayName"),
        "notes": raw.get("description"),
    })
    return out


def _lap_run_bike(lap: dict, n: int, bike: bool) -> Json:
    stride = _num(lap.get("strideLength"))
    out: Json = {
        "n": _int(lap.get("lapIndex")) or n,
        "type": lap.get("intensityType"),
        "step": _first(lap, "wktStepName", "workoutStepName") or (
            f"step {lap['wktStepIndex']}" if lap.get("wktStepIndex") is not None else None),
        "distance_m": _pos(lap.get("distance")),
        "duration_s": _pos(lap.get("duration")),
        "moving_s": _pos(lap.get("movingDuration")),
        "avg_hr_bpm": _pos(lap.get("averageHR")),
        "max_hr_bpm": _pos(lap.get("maxHR")),
        "elev_gain_m": _int(lap.get("elevationGain")),
        "elev_loss_m": _int(lap.get("elevationLoss")),
        "avg_power_w": _pos(lap.get("averagePower")),
        "np_w": _pos(lap.get("normalizedPower")),
        "max_power_w": _pos(lap.get("maxPower")),
    }
    if bike:
        out["speed_kmh"] = _speed_kmh(lap.get("averageSpeed"))
        out["cadence_rpm"] = _pos(lap.get("averageBikeCadence"))
    else:
        out.update({
            "pace_min_km": _pace_km(lap.get("averageSpeed")),
            "cadence_spm": _pos(lap.get("averageRunCadence")),
            "gct_ms": _pos(lap.get("groundContactTime")),
            "vo_cm": _pos(lap.get("verticalOscillation"), 1),
            "stride_m": _round(stride / 100, 2) if stride else None,
            "vertical_ratio_pct": _pos(lap.get("verticalRatio"), 1),
        })
    return out


_STROKE = {"FREESTYLE": "F", "BACKSTROKE": "K", "BREASTSTROKE": "B", "BUTTERFLY": "Y", "DRILL": "D", "MIXED": "M",
           "IM": "M", "INDIVIDUAL_MEDLEY": "M"}


def _lap_swim(lap: dict, n: int) -> Json:
    dist = _num(lap.get("distance")) or 0
    secs = _num(lap.get("duration")) or 0
    if not dist:
        return {"rest_s": int(_round(secs))}
    lengths = []
    for ln in lap.get("lengthDTOs") or []:
        if not isinstance(ln, dict):
            continue
        stroke = str(ln.get("swimStroke") or "")
        lengths.append([
            _r(ln.get("duration"), 1),
            _int(ln.get("totalNumberOfStrokes")),
            _int(ln.get("averageHR")),
            _STROKE.get(stroke, stroke[:1] or None),
        ])
    moving = _num(lap.get("movingDuration")) or secs
    return {
        "n": _int(lap.get("lapIndex")) or n,
        "stroke": _first(lap, "swimStroke", "strokeType"),
        "distance_m": _pos(dist),
        "duration_s": _pos(secs),
        "pace_min_100m": _mmss(moving / (dist / 100)) if moving else None,
        "avg_hr_bpm": _pos(lap.get("averageHR")),
        "max_hr_bpm": _pos(lap.get("maxHR")),
        "swolf": _pos(_first(lap, "averageSWOLF", "averageSwolf")),
        "strokes_per_length": _pos(lap.get("averageStrokes"), 1),
        "stroke_rate_spm": _pos(lap.get("averageSwimCadence")),
        "lengths": lengths,
    }


def _laps(raw_splits: Any, t: str) -> list[Json]:
    laps = (raw_splits or {}).get("lapDTOs") if isinstance(raw_splits, dict) else None
    out = []
    for i, lap in enumerate(laps or []):
        if not isinstance(lap, dict):
            continue
        if t in SWIM:
            out.append(_lap_swim(lap, i + 1))
        elif _num(lap.get("duration")):
            out.append(_lap_run_bike(lap, i + 1, bike=t in BIKE))
    return out


# ------------------------------------------------------------------ daily wellness

def _daily(day: str, sleep: Any, hrv: Any, stats: Any, ready: Any, weight: Any) -> Json:
    out: Json = {"date": day}
    hs = (hrv or {}).get("hrvSummary") or {} if isinstance(hrv, dict) else {}
    base = hs.get("baseline") or {}
    out.update({
        "hrv_ms": _pos(hs.get("lastNightAvg")),
        "hrv_7d_ms": _pos(hs.get("weeklyAvg")),
        "hrv_status": hs.get("status"),
        "hrv_baseline_ms": [_int(base.get("balancedLow")), _int(base.get("balancedUpper"))]
        if base.get("balancedLow") and base.get("balancedUpper") else None,
    })
    dto = (sleep or {}).get("dailySleepDTO") or {} if isinstance(sleep, dict) else {}
    secs = _num(dto.get("sleepTimeSeconds"))
    h = lambda k: _round(_num(dto.get(k)) / 3600, 2) if _num(dto.get(k)) else None  # noqa: E731
    if secs:
        out.update({
            "sleep_h": _round(secs / 3600, 2),
            "sleep_score": _int(((dto.get("sleepScores") or {}).get("overall") or {}).get("value")),
            "bed_local": _hm(dto.get("sleepStartTimestampLocal")),
            "wake_local": _hm(dto.get("sleepEndTimestampLocal")),
            "deep_h": h("deepSleepSeconds"),
            "rem_h": h("remSleepSeconds"),
            "light_h": h("lightSleepSeconds"),
            "awake_h": h("awakeSleepSeconds"),
            "resp_rate": _pos(dto.get("averageRespirationValue"), 1),
            "sleep_stress_avg": _pos(dto.get("avgSleepStress"), 1),
            "sleep_hr_avg_bpm": _pos(_first(dto, "avgHeartRate", "averageHeartRate")),
            "spo2_avg": _pos(dto.get("averageSpO2Value"), 1),
            "spo2_low": _pos(dto.get("lowestSpO2Value")),
        })
    st = stats if isinstance(stats, dict) else {}
    mod, vig = _num(st.get("moderateIntensityMinutes")), _num(st.get("vigorousIntensityMinutes"))
    stress_min = {k: _int((_num(st.get(f)) or 0) / 60) for k, f in (
        ("rest", "restStressDuration"), ("low", "lowStressDuration"),
        ("medium", "mediumStressDuration"), ("high", "highStressDuration"))}
    out.update({
        "rhr_bpm": _pos(st.get("restingHeartRate")) or _pos((sleep or {}).get("restingHeartRate") if isinstance(sleep, dict) else None),
        "bb_high": _int(st.get("bodyBatteryHighestValue")),
        "bb_low": _int(st.get("bodyBatteryLowestValue")),
        "bb_charged": _int(st.get("bodyBatteryChargedValue")),
        "bb_drained": _int(st.get("bodyBatteryDrainedValue")),
        "stress_avg": _pos(st.get("averageStressLevel")),
        "stress_max": _pos(st.get("maxStressLevel")),
        "stress_minutes": stress_min if any(stress_min.values()) else None,
        "steps": _pos(st.get("totalSteps")),
        "kcal_total": _pos(st.get("totalKilocalories")),
        "kcal_active": _pos(st.get("activeKilocalories")),
        "intensity_min": int(_round((mod or 0) + 2 * (vig or 0))) if (mod or vig) else None,
        "floors_up": _pos(st.get("floorsAscended")),
        "resp_waking_avg": _pos(st.get("avgWakingRespirationValue"), 1),
    })
    if "spo2_avg" not in out or out.get("spo2_avg") is None:
        out["spo2_avg"] = _pos(_first(st, "averageSpo2", "averageSpO2"), 1)
        out["spo2_low"] = _pos(_first(st, "lowestSpo2", "lowestSpO2"))
    # readiness: Garmin's morning entry
    entries = [e for e in (ready if isinstance(ready, list) else [ready]) if isinstance(e, dict) and e.get("score") is not None]
    if entries:
        r = min(entries, key=lambda e: str(e.get("timestamp") or e.get("timestampLocal") or ""))
        factors = {}
        for name, value_key, pct_key in (
            ("sleep", "sleepScore", "sleepScoreFactorPercent"),
            ("recovery_time", "recoveryTime", "recoveryTimeFactorPercent"),
            ("acute_load", "acuteLoad", "acwrFactorPercent"),
            ("hrv", "hrvWeeklyAverage", "hrvFactorPercent"),
            ("stress_history", "stressHistoryFactorFeedback", "stressHistoryFactorPercent"),
            ("sleep_history", "sleepHistoryFactorFeedback", "sleepHistoryFactorPercent"),
        ):
            f = _clean({"value": r.get(value_key), "pct": _int(r.get(pct_key))})
            if f:
                factors[name] = f
        out.update({"readiness": _int(r.get("score")), "readiness_level": r.get("level"), "readiness_factors": factors})
    if weight is not None:
        out["weight_kg"] = _kg(_entry(weight).get("weight"))
    out = _clean(out)
    return out if len(out) > 1 else {"date": day, "no_data": True}


def _hrv_readings(hrv: Any) -> list[list[Any]] | None:
    rows = (hrv or {}).get("hrvReadings") if isinstance(hrv, dict) else None
    out = [[_hm(r.get("readingTimeLocal")), _int(r.get("hrvValue"))] for r in rows or []
           if isinstance(r, dict) and r.get("hrvValue")]
    return out or None


# ------------------------------------------------------------------ fitness

def _history(store: Store, kind: str, start: str, end: str, value: Callable[[str, Any], Any]) -> Json | None:
    """latest value, the baseline from before the window, and each change inside it."""
    before = store.get_latest_before(kind, start)
    baseline = value(before[0], before[1]) if before else None
    hist, last = [], baseline
    for day, payload in store.get_daily(kind, start, end).items():
        v = value(day, payload)
        if v is not None and v != last:
            hist.append([day, v])
            last = v
    latest = hist[-1][1] if hist else baseline
    if latest is None:
        return None
    return _clean({"latest": latest, "baseline": baseline, "history": hist})


def _vo2(which: str) -> Callable[[str, Any], Any]:
    def get(day: str, raw: Any) -> Any:
        v = nz.vo2max(day, raw)
        return _r(v.get(which), 1) if v else None
    return get


def _training_status(day: str, raw: Any) -> Json | None:
    if not isinstance(raw, dict):
        return None
    acute = _find(raw, "acuteTrainingLoadDTO") or {}
    phrase = _find(raw, "trainingStatusFeedbackPhrase")
    status = re.sub(r"_\d+$", "", phrase) if isinstance(phrase, str) else None
    heat = _find(raw, "heatAltitudeAcclimationDTO") or {}
    out = _clean({
        "training_status": status,
        "acute_load": _int(_first(acute, "dailyTrainingLoadAcute", "acuteTrainingLoad")),
        "chronic_load": _int(_first(acute, "dailyTrainingLoadChronic", "chronicTrainingLoad")),
        "acwr": _r(_first(acute, "dailyAcuteChronicWorkloadRatio", "acwr"), 2),
        "acwr_status": acute.get("acwrStatus"),
        "heat_acclimation_pct": _int(heat.get("heatAcclimationPercentage")),
        "altitude_acclimation": _int(heat.get("altitudeAcclimation")) or None,
    })
    return out or None


def _load_focus(raw: Any) -> Json | None:
    m = _find(raw, "metricsTrainingLoadBalanceDTOMap")
    d = next((v for v in m.values() if isinstance(v, dict)), None) if isinstance(m, dict) else None
    if not d:
        return None
    pair = lambda lo, hi: [_int(d.get(lo)), _int(d.get(hi))] if d.get(lo) is not None and d.get(hi) is not None else None  # noqa: E731
    return _clean({
        "low_aerobic": _int(d.get("monthlyLoadAerobicLow")),
        "high_aerobic": _int(d.get("monthlyLoadAerobicHigh")),
        "anaerobic": _int(d.get("monthlyLoadAnaerobic")),
        "target_low_aerobic": pair("monthlyLoadAerobicLowTargetMin", "monthlyLoadAerobicLowTargetMax"),
        "target_high_aerobic": pair("monthlyLoadAerobicHighTargetMin", "monthlyLoadAerobicHighTargetMax"),
        "target_anaerobic": pair("monthlyLoadAnaerobicTargetMin", "monthlyLoadAnaerobicTargetMax"),
        "feedback": d.get("trainingBalanceFeedbackPhrase"),
    }) or None


def _score_history(raw: Any, key: str, start: str) -> Json | None:
    """Endurance / hill score: the latest, plus each value dated inside the window.

    Garmin's ranged answers nest dated rows (hill: a list of daily DTOs; endurance: weekly
    groups keyed by date), so collect every dated score anywhere in the payload."""
    rows: dict[str, int] = {}

    def walk(obj: Any, date_key: str | None = None) -> None:
        if isinstance(obj, dict):
            d = obj.get("calendarDate") or date_key
            v = _int(_first(obj, key, "groupAverage"))
            if d and v:
                rows[str(d)[:10]] = v
            for k, v2 in obj.items():
                walk(v2, k if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(k)) else None)
        elif isinstance(obj, list):
            for x in obj:
                walk(x)

    walk(raw)
    ordered = sorted(rows.items())
    latest = ordered[-1][1] if ordered else _int(_find(raw, key))
    hist = [[d, v] for d, v in ordered if d >= start]
    return _clean({"latest": latest, "history": hist}) or None


def _fitness(store: Store, start: str, end: str, missing: list[str]) -> Json:
    out: Json = {
        "vo2max_run": _history(store, "maxmetrics", start, end, _vo2("run")),
        "vo2max_bike": _history(store, "maxmetrics", start, end, _vo2("ride")),
    }

    def lt_hr(day: str, raw: Any) -> Any:
        v = nz.lactate_threshold(day, raw)
        return _int(v.get("hr")) if v else None

    def lt_pace(day: str, raw: Any) -> Any:
        v = nz.lactate_threshold(day, raw)
        return _mmss(v.get("pace_s_km")) if v else None

    def ftp(day: str, raw: Any) -> Any:
        v = nz.cycling_ftp(day, raw)
        return v["ftp"] if v else None

    def weight(day: str, raw: Any) -> Any:
        return _kg(_entry(raw).get("weight"))

    out["lt_hr_bpm"] = _history(store, "lt", start, end, lt_hr)
    out["lt_pace_min_km"] = _history(store, "lt", start, end, lt_pace)
    out["ftp_w"] = _history(store, "ftp", start, end, ftp)
    out["weight_kg"] = _history(store, "weight", start, end, weight)

    # race predictions: latest of all four, history of the 5k
    preds = [p for d, raw in store.get_daily("racepred", start, end).items() for p in nz.race_predictions(raw)]
    before = store.get_latest_before("racepred", start)
    base = nz.race_predictions(before[1]) if before else []
    last = (preds or base or [None])[-1]
    if last:
        hist, prev = [], base[-1]["5k"] if base else None
        for p in preds:
            if p.get("5k") and p["5k"] != prev:
                hist.append([p["date"], int(_round(p["5k"]))])
                prev = p["5k"]
        out["race_pred_s"] = _clean({
            "latest": {k: int(_round(last[k])) for k in ("5k", "10k", "half", "marathon") if last.get(k)},
            "history_5k": hist,
        })

    gear = store.get_one("gear", "latest")
    if gear:
        shoes = [s for s in nz.shoes(gear.get("gear"), gear.get("stats") or {}) if not s.get("retired")]
        out["gear"] = [_clean({"name": s["name"], "total_km": int(_round(s["km"])), "max_km": s.get("max_km")}) for s in shoes]

    # training status and load, per day
    status = store.get_daily("trainingstatus", start, end)
    daily_load = [[d, v] for d, raw in status.items() if (v := _training_status(d, raw))]
    out["daily_load"] = daily_load
    latest_status = next((raw for raw in reversed(list(status.values())) if raw), None)
    if latest_status:
        out["load_focus_4wk"] = _load_focus(latest_status)
        trend = _find(latest_status, "fitnessTrend")
        out["vo2max_trend"] = {1: "declining", 2: "steady", 3: "improving"}.get(trend, trend) if trend is not None else None
    for field in ("training_status", "acute_load", "acwr"):
        if not any(field in v for _, v in daily_load):
            missing.append(field)
    if not out.get("load_focus_4wk"):
        missing.append("load_focus_4wk")

    for kind, key, name in (("endurance", "overallScore", "endurance_score"), ("hill", "overallScore", "hill_score")):
        raw = store.get_one(kind, "latest")
        out[name] = _score_history(raw, key, start) if raw else None
        if not out[name]:
            missing.append(name)

    ready = store.get_daily("readiness", start, end)
    latest_ready = next((e for raw in reversed(list(ready.values()))
                         for e in (raw if isinstance(raw, list) else [raw]) if isinstance(e, dict) and e.get("recoveryTime") is not None), None)
    if latest_ready:
        out["recovery_time_h"] = _round(_num(latest_ready["recoveryTime"]) / 60, 1)
    else:
        missing.append("recovery_time_h")
    return _clean(out)


# ------------------------------------------------------------------ athlete

def _athlete(store: Store, end: str) -> Json:
    profile = store.get_one("profile", "latest") or {}
    user = profile.get("userData") if isinstance(profile, dict) else None
    user = user if isinstance(user, dict) else {}
    zones_raw = store.get_one("hrzones", "latest")
    zones = next((z for z in nz._rows(zones_raw) if str(z.get("sport", "DEFAULT")).upper() in ("DEFAULT", "RUNNING")), None)
    weight_row = store.get_latest_before("weight", (date.fromisoformat(end) + timedelta(days=1)).isoformat())
    lt_row = store.get_latest_before("lt", (date.fromisoformat(end) + timedelta(days=1)).isoformat())
    ftp_row = store.get_latest_before("ftp", (date.fromisoformat(end) + timedelta(days=1)).isoformat())
    lt = nz.lactate_threshold(lt_row[0], lt_row[1]) if lt_row else None
    ftp = nz.cycling_ftp(ftp_row[0], ftp_row[1]) if ftp_row else None
    out: Json = {
        "birth_date": str(user.get("birthDate") or "")[:10] or None,
        "height_cm": _pos(user.get("height")),
        "hr_max": _pos(zones.get("maxHeartRateUsed")) if zones else None,
        "lthr": (lt or {}).get("hr") or _pos(user.get("lactateThresholdHeartRate"))
        or (_pos(zones.get("lactateThresholdHeartRateUsed")) if zones else None),
        "ftp_w": (ftp or {}).get("ftp"),
        "hr_zones": [_int(zones.get(f"zone{i}Floor")) for i in range(1, 6)]
        if zones and all(zones.get(f"zone{i}Floor") for i in range(1, 6)) else None,
    }
    w = _kg(_entry(weight_row[1]).get("weight")) if weight_row else None
    if w:
        out["weight_kg"] = w
    elif _kg(user.get("weight")):
        out["weight_kg"] = _kg(user.get("weight"))
        out["weight_source"] = "profile"
    return _clean(out)


# ------------------------------------------------------------------ assemble

def _compact(text_obj: Json) -> str:
    """1-space indent, but short arrays of plain values on one line (lengths, zones, pairs)."""
    text = json.dumps(text_obj, indent=1, ensure_ascii=False)
    scalar = r'(?:-?\d+(?:\.\d+)?|"[^"\n]*"|true|false|null)'
    pattern = re.compile(r"\[\n\s*(" + scalar + r"(?:,\n\s*" + scalar + r")*)\n\s*\]")
    return pattern.sub(lambda m: "[" + re.sub(r",\n\s*", ", ", m.group(1)) + "]", text)


def build(store: Store, days: int = 28, now: datetime | None = None) -> Json:
    tz = ZoneInfo(TIMEZONE)
    now = now or datetime.now(tz)
    end_d = now.date()
    start_d = end_d - timedelta(days=days - 1)
    start, end = start_d.isoformat(), end_d.isoformat()
    missing: list[str] = []

    # activities: by local start time, oldest first, duplicates (same start + type) once
    seen, acts = set(), []
    raws = sorted(store.get_activities(start, end), key=lambda a: str(a.get("startTimeLocal") or ""))
    for raw in raws:
        key = (str(raw.get("startTimeLocal") or "")[:16], _type_key(raw))
        if key in seen:
            continue
        seen.add(key)
        a = _activity(raw)
        t = a["type"]
        if t in RUN | BIKE | SWIM:
            splits = store.get_one("splits", str(raw.get("activityId")))
            laps = _laps(splits, t)
            if laps:
                a["laps"] = laps
            else:
                a["laps_missing"] = True
        acts.append(_clean(a))

    kinds = {k: store.get_daily(k, start, end) for k in ("sleep", "hrv", "stats", "readiness", "weight")}
    daily = []
    d = start_d
    while d <= end_d:
        day = d.isoformat()
        daily.append(_daily(day, *(kinds[k].get(day) for k in ("sleep", "hrv", "stats", "readiness", "weight"))))
        d += timedelta(days=1)

    athlete = _athlete(store, end)
    for field in ("birth_date", "height_cm", "hr_max", "hr_zones"):
        if field not in athlete:
            missing.append(f"athlete.{field}")

    out = {
        "export": _clean({
            "schema_version": SCHEMA_VERSION,
            "generated_at": now.strftime("%Y-%m-%d %H:%M"),
            "timezone": TIMEZONE,
            "window_start": start,
            "window_end": end,
            "days": days,
            "activities_synced_until": store.get_meta("activities_synced_until"),
            "not_available": None,  # filled below
        }),
        "athlete": athlete,
        "fitness": _fitness(store, start, end, missing),
        "daily": daily,
        "activities": acts,
    }
    if missing:
        out["export"]["not_available"] = sorted(set(missing))

    # optional: overnight HRV readings, only while the export stays comfortably small
    readings = {day: r for day, raw in kinds["hrv"].items() if (r := _hrv_readings(raw))}
    if readings:
        for row in daily:
            if row["date"] in readings:
                row["sleep_hrv_readings"] = readings[row["date"]]
        if len(_compact(out).encode()) > OPTIONAL_BUDGET:
            for row in daily:
                row.pop("sleep_hrv_readings", None)
    return out


def text(store: Store, days: int = 28, now: datetime | None = None) -> str:
    """The export as pasteable text: compact JSON (no ```json fence; the UI adds it when copying)."""
    return _compact(build(store, days, now))
