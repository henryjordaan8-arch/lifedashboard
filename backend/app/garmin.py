"""Pull data from Garmin Connect into the local store."""

from __future__ import annotations

import contextlib
import hashlib
import logging
import os
import time
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable

from .config import Settings
from .store import Store

log = logging.getLogger(__name__)

# Days this close to today are always re-fetched: Garmin keeps revising them
# (late-syncing watch, body battery through the day, etc.).
REFRESH_RECENT_DAYS = 2
# Small pause between requests so a backfill doesn't trip Garmin's rate limiting.
REQUEST_PAUSE_S = 0.4
# Lap splits are fetched per activity: recent runs/rides (aerobic decoupling) and a
# year of swims (best 200 m / 400 m efforts for CSS; swims are few, so it's cheap).
SPLITS_DAYS = 60
STATUS_DAYS = 56  # training status per day: the longest coach export window
SWIM_SPLITS_DAYS = 365


class GarminNotConfigured(RuntimeError):
    pass


def token_file(tokenstore: str) -> Path:
    """Where python-garminconnect keeps the login for a GARMIN_TOKENSTORE value."""
    p = Path(tokenstore).expanduser()
    return p if p.name.endswith(".json") else p / "garmin_tokens.json"


def seed_tokens(settings: Settings) -> None:
    """On a server, write the pasted GARMIN_TOKENS to disk.

    Done once per pasted value: after that the file is refreshed in place, and a
    newly pasted value (e.g. after the login expired) replaces it.
    """
    if not settings.garmin_tokens:
        return
    path = token_file(settings.garmin_tokenstore)
    marker = path.with_suffix(".seeded")
    digest = hashlib.sha256(settings.garmin_tokens.encode()).hexdigest()
    if path.exists() and marker.exists() and marker.read_text() == digest:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(settings.garmin_tokens)
    path.chmod(0o600)
    marker.write_text(digest)
    log.info("Saved Garmin login from GARMIN_TOKENS to %s", path)


def save_tokens(client: Any, settings: Settings) -> None:
    """Persist the (possibly refreshed) login so it survives restarts."""
    with contextlib.suppress(Exception):
        client.client.dump(str(token_file(settings.garmin_tokenstore)))


def connect(settings: Settings, prompt_mfa: Callable[[], str] | None = None):
    """Log in, reusing cached tokens when possible."""
    from garminconnect import Garmin

    seed_tokens(settings)
    client = Garmin(
        settings.garmin_email or None,
        settings.garmin_password or None,
        prompt_mfa=prompt_mfa,
    )
    try:
        client.login(settings.garmin_tokenstore)
    except Exception as exc:  # noqa: BLE001 - surface any login failure the same way
        if not (settings.garmin_email and settings.garmin_password):
            if settings.require_password or os.getenv("GITHUB_ACTIONS"):  # hosted
                raise GarminNotConfigured(
                    "Garmin login missing or expired. On your computer run `python3 start.py --login`, "
                    "then `python3 start.py --garmin-token`, and paste the output into GARMIN_TOKENS "
                    "(GitHub: Settings → Secrets and variables → Actions), then run the workflow again."
                ) from exc
            raise GarminNotConfigured(
                "Not logged in to Garmin yet. Run `python3 start.py --login` "
                "(or double-click garmin-login) once, then click Sync now."
            ) from exc
        raise
    # The library only auto-saves refreshed tokens after a password login; make it
    # do so after a token login too, so a long-running server never loses its login.
    if hasattr(client, "client") and hasattr(client.client, "_tokenstore_path"):
        client.client._tokenstore_path = str(token_file(settings.garmin_tokenstore))
    save_tokens(client, settings)
    return client


def _days(start: date, end: date):
    d = start
    while d <= end:
        yield d
        d += timedelta(days=1)


def sync(
    client: Any,
    store: Store,
    backfill_days: int,
    today: date | None = None,
    activity_backfill_days: int | None = None,
) -> dict[str, int]:
    """Fetch anything missing (or recent) for the last `backfill_days` days."""
    today = today or date.today()
    start = today - timedelta(days=backfill_days)
    counts = {"sleep": 0, "hrv": 0, "stats": 0, "readiness": 0, "maxmetrics": 0, "activities": 0}

    fetchers: dict[str, Callable[[str], Any]] = {
        "sleep": client.get_sleep_data,
        "hrv": client.get_hrv_data,
        "stats": client.get_stats,
        "readiness": client.get_training_readiness,
        "maxmetrics": client.get_max_metrics,  # VO2 max
    }

    for d in _days(start, today):
        day = d.isoformat()
        recent = (today - d).days <= REFRESH_RECENT_DAYS
        for kind, fetch in fetchers.items():
            if not recent and store.has_daily(kind, day):
                continue
            try:
                payload = fetch(day)
            except Exception as exc:  # noqa: BLE001 - one bad day shouldn't abort the sync
                log.warning("garmin %s %s failed: %s", kind, day, exc)
                continue
            # Store empties too, so days without data aren't re-requested forever.
            store.put_daily(kind, day, payload or {})
            counts[kind] += 1
            time.sleep(REQUEST_PAUSE_S)

    # Activities: ranged calls. Normally just the last few days; on the first sync the
    # whole window, and if the window was made longer since (e.g. 2 -> 5 years), the
    # older stretch that hasn't been fetched yet.
    want_from = today - timedelta(days=max(backfill_days, activity_backfill_days or 0))
    until = store.get_meta("activities_synced_until")
    have_from = store.get_meta("activities_synced_from")
    ranges: list[tuple[date, date]] = []
    if not until:
        ranges.append((want_from, today))
    else:
        ranges.append((date.fromisoformat(until) - timedelta(days=REFRESH_RECENT_DAYS), today))
        oldest = date.fromisoformat(have_from) if have_from else date.fromisoformat(until)
        if want_from < oldest:
            ranges.append((want_from, oldest))
    counts["activities"] = 0
    for start_d, end_d in ranges:
        items = client.get_activities_by_date(start_d.isoformat(), end_d.isoformat()) or []
        store.put_activities(
            (int(a["activityId"]), str(a.get("startTimeLocal", ""))[:10], a)
            for a in items
            if a.get("activityId") is not None
        )
        counts["activities"] += len(items)
    store.set_meta("activities_synced_until", today.isoformat())
    oldest_have = date.fromisoformat(have_from) if have_from else today
    store.set_meta("activities_synced_from", min(want_from, oldest_have).isoformat())

    # Lap splits (stored under kind "splits", keyed by activity id).
    from .normalize import activity as normalize_activity

    counts["splits"] = 0
    since_splits = (today - timedelta(days=SPLITS_DAYS)).isoformat()
    since_swims = (today - timedelta(days=SWIM_SPLITS_DAYS)).isoformat()
    for raw in store.get_activities(since_swims, today.isoformat()):
        a = normalize_activity(raw)
        wanted = a and (a["sport"] == "swim" or (a["sport"] in ("run", "ride") and a["date"] >= since_splits))
        if not wanted or store.has_daily("splits", str(a["id"])):
            continue
        try:
            payload = client.get_activity_splits(str(a["id"]))
        except Exception as exc:  # noqa: BLE001
            log.warning("garmin splits %s failed: %s", a["id"], type(exc).__name__)
            continue
        store.put_daily("splits", str(a["id"]), payload or {})
        counts["splits"] += 1
        time.sleep(REQUEST_PAUSE_S)

    counts["extras"] = sync_extras(client, store, today)
    return counts


EXTRAS_DAYS = 365  # race predictions and weight history (Garmin caps predictions at a year per call)


def sync_extras(client: Any, store: Store, today: date) -> int:
    """Race predictions, lactate threshold, cycling FTP, weight and shoes.

    Each is optional (not every watch or account has them), so a failure is logged
    and skipped. Ranged ones fetch the year once, then only the last few days.
    """
    done = 0
    t = today.isoformat()
    since = store.get_meta("extras_synced_until")
    start = max(today - timedelta(days=EXTRAS_DAYS),
                date.fromisoformat(since) - timedelta(days=REFRESH_RECENT_DAYS) if since else date.min)

    def attempt(name: str, fn: Callable[[], None]) -> None:
        nonlocal done
        try:
            fn()
            done += 1
        except Exception as exc:  # noqa: BLE001 - optional extras never fail the sync
            log.warning("garmin %s failed: %s", name, type(exc).__name__)

    def race_predictions() -> None:
        raw = client.get_race_predictions(start.isoformat(), t, "daily")
        for row in raw if isinstance(raw, list) else [raw]:
            if isinstance(row, dict) and row.get("calendarDate"):
                store.put_daily("racepred", str(row["calendarDate"])[:10], row)

    def weight() -> None:
        raw = client.get_body_composition(start.isoformat(), t) or {}
        for row in raw.get("dateWeightList") or []:
            if isinstance(row, dict) and row.get("calendarDate"):
                store.put_daily("weight", str(row["calendarDate"])[:10], row)

    def shoes() -> None:
        profile = client.connectapi("/userprofile-service/socialProfile") or {}
        number = profile.get("profileId") or (client.get_device_last_used() or {}).get("userProfileNumber")
        gear = client.get_gear(str(number)) or []
        stats = {g["uuid"]: client.get_gear_stats(g["uuid"]) for g in gear
                 if isinstance(g, dict) and g.get("uuid") and "shoe" in str(g.get("gearTypeName", "")).lower()}
        store.put_daily("gear", "latest", {"gear": gear, "stats": stats})

    attempt("race predictions", race_predictions)
    # Latest values only; one snapshot per day builds up their history.
    attempt("lactate threshold", lambda: store.put_daily(
        "lt", t, client.connectapi("/biometric-service/biometric/latestLactateThreshold")))
    attempt("cycling FTP", lambda: store.put_daily("ftp", t, client.get_cycling_ftp()))
    attempt("weight", weight)
    attempt("shoes", shoes)

    # For the coach export: profile basics, heart-rate zones, training status and scores.
    def profile() -> None:
        user = (client.get_user_profile() or {}).get("userData") or {}
        keep = ("birthDate", "height", "weight", "lactateThresholdHeartRate")  # nothing else (no email etc.)
        store.put_daily("profile", "latest", {"userData": {k: user.get(k) for k in keep if user.get(k) is not None}})

    def training_status() -> None:
        first = today - timedelta(days=STATUS_DAYS - 1)
        d = first
        while d <= today:
            day = d.isoformat()
            if (today - d).days <= REFRESH_RECENT_DAYS or not store.has_daily("trainingstatus", day):
                store.put_daily("trainingstatus", day, client.get_training_status(day) or {})
                time.sleep(REQUEST_PAUSE_S)
            d += timedelta(days=1)

    score_from = (today - timedelta(days=120)).isoformat()
    attempt("profile", profile)
    attempt("heart-rate zones", lambda: store.put_daily(
        "hrzones", "latest", client.connectapi("/biometric-service/heartRateZones") or []))
    attempt("training status", training_status)
    attempt("endurance score", lambda: store.put_daily("endurance", "latest", client.get_endurance_score(score_from, t) or {}))
    attempt("hill score", lambda: store.put_daily("hill", "latest", client.get_hill_score(score_from, t) or {}))
    store.set_meta("extras_synced_until", t)
    return done
