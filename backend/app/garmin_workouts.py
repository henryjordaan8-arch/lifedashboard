"""Calendar to Garmin workouts (spec: docs/garmin-workouts.md).

The coach writes a structured workout into a training event in the AI calendar, between
[garmin] and [/garmin]. The calendar refresh only reads those blocks and updates the local
garmin_workouts table; a workout reaches Garmin Connect only from an explicit button
(send / update / delete). The app only ever touches workouts it created, tracked by the
stored Garmin workout id and named "Coach: ...". Every Garmin write is written to an audit log.

Keep the block parsing, preview text and Garmin conversion in step with the phone app's
copy in frontend/src/mobile/garminWorkouts.ts.
"""

from __future__ import annotations

import hashlib
import html
import json
import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from .store import Store

NAME_PREFIX = "Coach: "
WINDOW_DAYS = 14  # today to 14 days ahead
PAST_DAYS = 7  # how far back the refresh looks, to notice an event moved into the past
SPORTS = {"run": (1, "running"), "bike": (2, "cycling"), "swim": (4, "swimming")}
STEP_TYPES = {"warmup": (1, "warmup"), "cooldown": (2, "cooldown"), "interval": (3, "interval"),
              "recovery": (4, "recovery"), "rest": (5, "rest")}
LABEL = {"warmup": "Warm-up", "cooldown": "Cool-down", "interval": "", "recovery": "Recovery", "rest": "Rest"}
TARGETS = ("pace", "hr", "power", "cadence")
BLOCK = re.compile(r"\[garmin\](.*?)\[/garmin\]", re.S | re.I)


class BlockError(ValueError):
    """The [garmin] block can't be used; the message is shown in the row."""


# ------------------------------------------------------------------ parsing

def plain_text(description: str | None) -> str:
    """Google may send the description as HTML: keep the text (<br> and paragraphs become newlines)."""
    text = description or ""
    text = re.sub(r"<br\s*/?>|</(p|div|li)>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    return html.unescape(text).replace("\u00a0", " ")


def extract_block(description: str | None) -> str | None:
    m = BLOCK.search(plain_text(description))
    return m.group(1).strip() if m else None


def _mmss(value: Any, where: str) -> int:
    if not isinstance(value, str) or not re.fullmatch(r"\d{1,2}:[0-5]\d", value.strip()):
        raise BlockError(f'{where}: pace must be "m:ss" text, like "4:25"')
    m, s = value.strip().split(":")
    secs = int(m) * 60 + int(s)
    if secs <= 0:
        raise BlockError(f"{where}: pace must be more than 0:00")
    return secs


def _positive(value: Any, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        raise BlockError(f"{where} must be a number above 0")
    return int(value) if float(value).is_integer() else round(float(value), 1)


def _pair(value: Any, where: str) -> list[float]:
    if not isinstance(value, list) or len(value) != 2:
        raise BlockError(f"{where} must be [low, high]")
    lo, hi = (_positive(v, where) for v in value)
    return [min(lo, hi), max(lo, hi)]


def _step(raw: Any, sport: str, where: str) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise BlockError(f"{where} must be an object")
    kind = raw.get("type")
    if kind not in STEP_TYPES:
        raise BlockError(f"{where}: type must be one of {', '.join(STEP_TYPES)}")
    out: dict[str, Any] = {"type": kind}
    ends = [k for k in ("time_s", "distance_m", "lap_button") if raw.get(k) not in (None, False)]
    if len(ends) != 1:
        raise BlockError(f"{where}: give exactly one of time_s, distance_m or lap_button")
    if ends[0] == "lap_button":
        if raw["lap_button"] is not True:
            raise BlockError(f"{where}: lap_button must be true")
        out["lap_button"] = True
    else:
        out[ends[0]] = _positive(raw[ends[0]], f"{where} {ends[0]}")
    targets = [k for k in TARGETS if raw.get(k) is not None]
    if len(targets) > 1:
        raise BlockError(f"{where}: one target at most (pace, hr, power or cadence)")
    if targets:
        t = targets[0]
        if t == "pace":
            if sport == "bike":
                raise BlockError(f"{where}: bike steps take power, hr or cadence, not pace")
            v = raw["pace"]
            if not isinstance(v, list) or len(v) != 2:
                raise BlockError(f'{where}: pace must be ["slow m:ss", "fast m:ss"]')
            a, b = (_mmss(x, where) for x in v)
            out["pace"] = [max(a, b), min(a, b)]  # seconds per km (or 100 m): slow, fast
        else:
            out[t] = _pair(raw[t], f"{where} {t}")
    notes = raw.get("notes")
    if notes is not None:
        if not isinstance(notes, str):
            raise BlockError(f"{where}: notes must be text")
        if len(notes) > 50:
            raise BlockError(f"{where}: notes can be 50 characters at most")
        if notes.strip():
            out["notes"] = notes.strip()
    unknown = set(raw) - {"type", "time_s", "distance_m", "lap_button", "notes", *TARGETS}
    if unknown:
        raise BlockError(f"{where}: unknown field {sorted(unknown)[0]}")
    return out


def parse_block(text: str) -> dict[str, Any]:
    """The block's JSON, validated and normalised (so whitespace or key order never changes its hash)."""
    try:
        raw = json.loads(text)
    except json.JSONDecodeError as exc:
        raise BlockError(f"not valid JSON (line {exc.lineno}, column {exc.colno}): {exc.msg}") from None
    if not isinstance(raw, dict):
        raise BlockError("the block must be one JSON object")
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        raise BlockError("name is missing")
    sport = raw.get("sport")
    if sport not in SPORTS:
        raise BlockError("sport must be run, bike or swim")
    steps = raw.get("steps")
    if not isinstance(steps, list) or not steps:
        raise BlockError("steps is missing or empty")
    out_steps: list[dict[str, Any]] = []
    for i, s in enumerate(steps, 1):
        where = f"step {i}"
        if isinstance(s, dict) and "repeat" in s:
            n = s.get("repeat")
            if isinstance(n, bool) or not isinstance(n, int) or n < 1:
                raise BlockError(f"{where}: repeat must be a whole number of 1 or more")
            inner = s.get("steps")
            if not isinstance(inner, list) or not inner:
                raise BlockError(f"{where}: a repeat needs steps")
            if any(isinstance(x, dict) and "repeat" in x for x in inner):
                raise BlockError(f"{where}: repeats can't be nested")
            out_steps.append({"repeat": n, "steps": [_step(x, sport, f"{where}.{j}") for j, x in enumerate(inner, 1)]})
        else:
            out_steps.append(_step(s, sport, where))
    return {"name": name.strip(), "sport": sport, "steps": out_steps}


def block_hash(workout: dict[str, Any]) -> str:
    return hashlib.sha256(json.dumps(workout, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


# ------------------------------------------------------------------ preview text

def _clock(secs: float) -> str:
    s = int(round(secs))
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def _distance(m: float) -> str:
    return f"{m / 1000:.2f} km" if m >= 1000 else f"{m:g} m"


def _step_text(s: dict[str, Any], sport: str) -> str:
    end = _clock(s["time_s"]) if "time_s" in s else _distance(s["distance_m"]) if "distance_m" in s else "until lap"
    target = ""
    if "pace" in s:
        slow, fast = s["pace"]
        target = f" at {_clock(fast)}–{_clock(slow)}/{'100m' if sport == 'swim' else 'km'}"
    elif "hr" in s:
        target = f" at {s['hr'][0]:g}–{s['hr'][1]:g} bpm"
    elif "power" in s:
        target = f" at {s['power'][0]:g}–{s['power'][1]:g} W"
    elif "cadence" in s:
        target = f" at {s['cadence'][0]:g}–{s['cadence'][1]:g} {'rpm' if sport == 'bike' else 'spm'}"
    label = LABEL[s["type"]]
    text = f"{label} {end}{target}" if label else f"{end}{target}"
    return text + (f" ({s['notes']})" if "notes" in s else "")


def preview(workout: dict[str, Any]) -> str:
    parts = []
    for s in workout["steps"]:
        if "repeat" in s:
            parts.append(f"{s['repeat']} × [" + " · ".join(_step_text(x, workout["sport"]) for x in s["steps"]) + "]")
        else:
            parts.append(_step_text(s, workout["sport"]))
    return " · ".join(parts)


# ------------------------------------------------------------------ Garmin's workout format

def _garmin_step(s: dict[str, Any], sport: str, order: int, child: int | None) -> dict[str, Any]:
    type_id, type_key = STEP_TYPES[s["type"]]
    if "time_s" in s:
        end, value = {"conditionTypeId": 2, "conditionTypeKey": "time"}, float(s["time_s"])
    elif "distance_m" in s:
        end, value = {"conditionTypeId": 3, "conditionTypeKey": "distance"}, float(s["distance_m"])
    else:
        end, value = {"conditionTypeId": 1, "conditionTypeKey": "lap.button"}, None
    step: dict[str, Any] = {
        "type": "ExecutableStepDTO",
        "stepOrder": order,
        "stepType": {"stepTypeId": type_id, "stepTypeKey": type_key},
        "endCondition": end,
        "endConditionValue": value,
        "targetType": {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target"},
    }
    if child is not None:
        step["childStepId"] = child
    if "pace" in s:
        per = 100 if sport == "swim" else 1000
        slow, fast = s["pace"]
        step["targetType"] = {"workoutTargetTypeId": 6, "workoutTargetTypeKey": "pace.zone"}
        step["targetValueOne"] = round(per / slow, 3)  # slower speed first (m/s)
        step["targetValueTwo"] = round(per / fast, 3)
    for key, (tid, tkey) in (("hr", (4, "heart.rate.zone")), ("power", (2, "power.zone")), ("cadence", (3, "cadence"))):
        if key in s:
            step["targetType"] = {"workoutTargetTypeId": tid, "workoutTargetTypeKey": tkey}
            step["targetValueOne"], step["targetValueTwo"] = float(s[key][0]), float(s[key][1])
    if "notes" in s:
        step["description"] = s["notes"]
    return step


def to_garmin(workout: dict[str, Any]) -> dict[str, Any]:
    """Garmin Connect's workout JSON (one segment; stepOrder runs through repeat groups too)."""
    sport_id, sport_key = SPORTS[workout["sport"]]
    sport = {"sportTypeId": sport_id, "sportTypeKey": sport_key}
    steps, order, child, total = [], 0, 0, 0.0
    for s in workout["steps"]:
        if "repeat" in s:
            order += 1
            child += 1
            group = {
                "type": "RepeatGroupDTO",
                "stepOrder": order,
                "stepType": {"stepTypeId": 6, "stepTypeKey": "repeat"},
                "childStepId": child,
                "numberOfIterations": s["repeat"],
                "endCondition": {"conditionTypeId": 7, "conditionTypeKey": "iterations"},
                "endConditionValue": float(s["repeat"]),
                "smartRepeat": False,
                "workoutSteps": [],
            }
            for x in s["steps"]:
                order += 1
                group["workoutSteps"].append(_garmin_step(x, workout["sport"], order, child))
                total += s["repeat"] * x.get("time_s", 0)
            steps.append(group)
        else:
            order += 1
            steps.append(_garmin_step(s, workout["sport"], order, None))
            total += s.get("time_s", 0)
    out = {
        "workoutName": NAME_PREFIX + workout["name"],
        "description": "From the coach calendar (Lifedashboard)",
        "sportType": sport,
        "workoutSegments": [{"segmentOrder": 1, "sportType": sport, "workoutSteps": steps}],
    }
    if total:
        out["estimatedDurationInSecs"] = int(total)
    return out


# ------------------------------------------------------------------ the local table

SCHEMA = """
CREATE TABLE IF NOT EXISTS garmin_workouts (
    event_id          TEXT PRIMARY KEY,
    event_date        TEXT NOT NULL,
    title             TEXT,
    block             TEXT,      -- normalised block JSON (null while it doesn't parse)
    block_hash        TEXT,
    sent_hash         TEXT,      -- hash and date Garmin has, after a send
    sent_date         TEXT,
    garmin_workout_id TEXT,
    status            TEXT NOT NULL,  -- new | sent | changed | removed | error
    last_error        TEXT,
    present           INTEGER NOT NULL DEFAULT 1,  -- the event (with a block) is still in the calendar
    sent_at           TEXT,
    updated_at        TEXT
);
CREATE TABLE IF NOT EXISTS garmin_workout_log (
    at                TEXT NOT NULL,
    action            TEXT NOT NULL,
    event_id          TEXT,
    garmin_workout_id TEXT,
    result            TEXT NOT NULL
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def init(store: Store) -> None:
    store.conn.executescript(SCHEMA)


def _rows(store: Store) -> list[dict[str, Any]]:
    cur = store.conn.execute("SELECT * FROM garmin_workouts ORDER BY event_date, event_id")
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def _row(store: Store, event_id: str) -> dict[str, Any] | None:
    cur = store.conn.execute("SELECT * FROM garmin_workouts WHERE event_id = ?", (event_id,))
    r = cur.fetchone()
    return dict(zip([c[0] for c in cur.description], r)) if r else None


def _save(store: Store, row: dict[str, Any]) -> None:
    row = {**row, "updated_at": _now()}
    cols = list(row)
    with store.conn:
        store.conn.execute(
            f"INSERT OR REPLACE INTO garmin_workouts ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
            [row[c] for c in cols],
        )


def _log(store: Store, action: str, event_id: str | None, workout_id: Any, result: str) -> None:
    with store.conn:
        store.conn.execute(
            "INSERT INTO garmin_workout_log (at, action, event_id, garmin_workout_id, result) VALUES (?, ?, ?, ?, ?)",
            (_now(), action, event_id, str(workout_id) if workout_id is not None else None, result[:300]),
        )


def log_entries(store: Store, limit: int = 50) -> list[dict[str, Any]]:
    cur = store.conn.execute("SELECT * FROM garmin_workout_log ORDER BY rowid DESC LIMIT ?", (limit,))
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


# ------------------------------------------------------------------ refresh (read-only towards Garmin)

def refresh(store: Store, events: list[dict[str, Any]], today: date) -> None:
    """Bring the table in line with the coach calendar's events. Never calls Garmin.

    events: calendar events from (today - PAST_DAYS) to (today + WINDOW_DAYS), each with
    uid, start, title, description and status.
    """
    init(store)
    seen: set[str] = set()
    for ev in events:
        text = extract_block(ev.get("description"))
        if text is None or str(ev.get("status") or "").upper() == "CANCELLED":
            continue  # events without a block are ignored completely
        event_id = str(ev.get("uid") or ev["id"])
        seen.add(event_id)
        event_date = str(ev["start"])[:10]
        row = _row(store, event_id) or {"event_id": event_id, "garmin_workout_id": None, "sent_hash": None,
                                         "sent_date": None, "sent_at": None}
        row.update(event_date=event_date, title=ev.get("title"), present=1)
        try:
            workout = parse_block(text)
        except BlockError as exc:
            row.update(block=None, block_hash=None, status="error", last_error=str(exc))
            _save(store, row)
            continue
        h = block_hash(workout)
        garmin_error = row.get("status") == "error" and (row.get("last_error") or "").startswith("Garmin")
        row.update(block=json.dumps(workout), block_hash=h)
        if row.get("garmin_workout_id"):
            same = row.get("sent_hash") == h and row.get("sent_date") == event_date
            row["status"] = "sent" if same else "changed"
        else:
            row["status"] = "new"
        if garmin_error and row["status"] != "sent":
            row["status"] = "error"  # keep the failed Garmin call visible (Retry) until a button works
        else:
            row["last_error"] = None
        _save(store, row)

    # Rows whose event (or block) is gone: removed if Garmin has the workout, else forget them.
    lo = (today - timedelta(days=PAST_DAYS)).isoformat()
    hi = (today + timedelta(days=WINDOW_DAYS)).isoformat()
    for row in _rows(store):
        if row["event_id"] in seen or not (lo <= row["event_date"] <= hi):
            continue
        if row.get("garmin_workout_id"):
            if row["status"] != "removed":
                _save(store, {**row, "status": "removed", "present": 0})
        else:
            with store.conn:
                store.conn.execute("DELETE FROM garmin_workouts WHERE event_id = ?", (row["event_id"],))


def panel(store: Store, today: date) -> list[dict[str, Any]]:
    """The rows for the Garmin workouts panel, with the one action each offers."""
    init(store)
    out = []
    t = today.isoformat()
    for row in _rows(store):
        workout = json.loads(row["block"]) if row.get("block") else None
        status = row["status"]
        past = row["event_date"] < t
        action = None
        if past and status in ("new", "changed", "error") and not row.get("garmin_workout_id"):
            status, action = "past", None  # "Past, not sent"
        elif status == "new":
            action = "send"
        elif status == "changed":
            action = "update"
        elif status == "removed":
            action = "delete"
        elif status == "error" and (row.get("last_error") or "").startswith("Garmin") and not past:
            action = "retry"
        if past and status == "sent":
            action = None
        out.append({
            "event_id": row["event_id"],
            "date": row["event_date"],
            "title": row.get("title"),
            "name": workout["name"] if workout else row.get("title"),
            "sport": workout["sport"] if workout else None,
            "status": status,
            "action": action,
            "preview": preview(workout) if workout else None,
            "error": row.get("last_error"),
            "garmin_workout_id": row.get("garmin_workout_id"),
            "sent_at": row.get("sent_at"),
        })
    return out


# ------------------------------------------------------------------ Garmin writes (buttons only)

class GarminLoginNeeded(RuntimeError):
    pass


def _is_404(exc: Exception) -> bool:
    status = getattr(getattr(exc, "response", None), "status_code", None)
    return status == 404 or "404" in type(exc).__name__ or " 404" in str(exc)[:200]


def _is_auth(exc: Exception) -> bool:
    status = getattr(getattr(exc, "response", None), "status_code", None)
    return status in (401, 403) or "Authentication" in type(exc).__name__


def _garmin_error(store: Store, row: dict[str, Any], action: str, exc: Exception) -> str:
    if _is_auth(exc):
        msg = "Garmin login needed"
    else:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        msg = f"Garmin {action} failed" + (f" (HTTP {status})" if status else f" ({type(exc).__name__})")
    _save(store, {**row, "status": "error", "last_error": msg})
    _log(store, action, row["event_id"], row.get("garmin_workout_id"), f"error: {msg}")
    return msg


def _create_and_schedule(store: Store, client: Any, row: dict[str, Any], action: str) -> dict[str, Any]:
    workout = json.loads(row["block"])
    created = client.upload_workout(to_garmin(workout))
    workout_id = (created or {}).get("workoutId")
    if not workout_id:
        raise RuntimeError("Garmin didn't return a workout id")
    _log(store, f"{action}:create", row["event_id"], workout_id, "ok")
    row = {**row, "garmin_workout_id": str(workout_id)}
    _save(store, row)  # remember the id first, so a failed schedule never leaves an orphan behind
    client.schedule_workout(workout_id, row["event_date"])
    _log(store, f"{action}:schedule", row["event_id"], workout_id, f"ok {row['event_date']}")
    row.update(status="sent", sent_hash=row["block_hash"], sent_date=row["event_date"], sent_at=_now(), last_error=None)
    _save(store, row)
    return row


def _delete_remote(store: Store, client: Any, row: dict[str, Any], action: str) -> None:
    workout_id = row.get("garmin_workout_id")
    if not workout_id:
        return
    try:
        client.delete_workout(workout_id)
        _log(store, f"{action}:delete", row["event_id"], workout_id, "ok")
    except Exception as exc:  # noqa: BLE001
        if not _is_404(exc):
            raise
        _log(store, f"{action}:delete", row["event_id"], workout_id, "already gone (404)")


def act(store: Store, client_factory: Callable[[], Any], event_id: str, action: str, confirm: bool = False) -> dict[str, Any]:
    """Run one button: send, update, delete or retry. Returns {ok, message, row}."""
    init(store)
    row = _row(store, event_id)
    if not row:
        return {"ok": False, "message": "No such workout"}
    if action == "retry":
        action = "delete" if not row.get("present") else "update" if row.get("garmin_workout_id") else "send"
    if action in ("send", "update") and not row.get("block"):
        return {"ok": False, "message": row.get("last_error") or "The block doesn't parse"}
    if action == "delete" and not confirm:
        return {"ok": False, "message": "Deleting needs confirm: true"}
    try:
        client = client_factory()
    except Exception as exc:  # noqa: BLE001 - expired session etc.: send nothing
        msg = "Garmin login needed"
        _log(store, action, event_id, row.get("garmin_workout_id"), f"error: {msg} ({type(exc).__name__})")
        return {"ok": False, "message": msg}
    try:
        if action == "send":
            if row.get("garmin_workout_id"):
                return {"ok": False, "message": "Already on Garmin: use Update"}
            row = _create_and_schedule(store, client, row, "send")
        elif action == "update":
            _delete_remote(store, client, row, "update")
            row = {**row, "garmin_workout_id": None}
            _save(store, row)
            row = _create_and_schedule(store, client, row, "update")
        elif action == "delete":
            _delete_remote(store, client, row, "delete")
            with store.conn:
                store.conn.execute("DELETE FROM garmin_workouts WHERE event_id = ?", (event_id,))
            return {"ok": True, "message": "Deleted from Garmin"}
        else:
            return {"ok": False, "message": f"Unknown action {action}"}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "message": _garmin_error(store, _row(store, event_id) or row, action, exc)}
    day = date.fromisoformat(row["event_date"])
    return {"ok": True, "message": f"Scheduled for {day:%a} {day.day} {day:%b}", "row": row}


def send_new(store: Store, client_factory: Callable[[], Any], today: date) -> dict[str, Any]:
    """Send every New row, one at a time, stopping on the first error."""
    sent = 0
    for r in panel(store, today):
        if r["action"] != "send":
            continue
        res = act(store, client_factory, r["event_id"], "send")
        if not res["ok"]:
            return {"ok": False, "sent": sent, "message": f"Sent {sent}; stopped at {r['name']}: {res['message']}"}
        sent += 1
    return {"ok": True, "sent": sent, "message": f"Sent {sent} workout{'s' if sent != 1 else ''}"}
