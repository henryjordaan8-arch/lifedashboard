import json
import re
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app import coach_export, demo
from app.store import Store

NOW = datetime(2026, 12, 19, 18, 5, tzinfo=ZoneInfo("Africa/Johannesburg"))


def _store() -> Store:
    s = Store(":memory:")
    demo.seed(s, 120, today=NOW.date(), activity_days=120)
    return s


def test_window_and_order():
    out = coach_export.build(_store(), 28, NOW)
    assert out["export"]["window_start"] == "2026-11-22" and out["export"]["window_end"] == "2026-12-19"
    assert out["export"]["schema_version"] == "coach-export-1"
    assert len(out["daily"]) == 28
    assert [d["date"] for d in out["daily"]] == sorted(d["date"] for d in out["daily"])
    starts = [a["start_local"] for a in out["activities"]]
    assert starts == sorted(starts) and all("2026-11-22" <= s[:10] <= "2026-12-19" for s in starts)
    assert list(out) == ["export", "athlete", "fitness", "daily", "activities"]


def test_laps_rests_and_units():
    out = coach_export.build(_store(), 28, NOW)
    swims = [a for a in out["activities"] if a["type"] == "lap_swimming"]
    runs = [a for a in out["activities"] if a["type"] == "running"]
    assert swims and runs
    assert all(a.get("laps") for a in runs + swims)
    assert any("rest_s" in lap for a in swims for lap in a["laps"])
    assert all(re.fullmatch(r"\d+:\d\d", a["pace_min_km"]) for a in runs)
    assert all(isinstance(lap.get("distance_m", 0), int) for a in runs for lap in a["laps"])


def test_no_nulls_or_empties():
    text = coach_export.text(_store(), 28, NOW)
    assert ": null" not in text and ": {}" not in text and ": []" not in text


def test_no_secrets_or_gps():
    s = _store()
    s.put_daily("profile", "latest", {"userData": {"birthDate": "1995-04-12", "height": 182}})
    text = coach_export.text(s, 56, NOW).lower()
    for needle in ("token", "@", '"lat"', '"lon"', "latitude", "longitude", "password", "email"):
        assert needle not in text, needle


def test_size_budget_and_missing_listed():
    text = coach_export.text(_store(), 56, NOW)
    assert len(text.encode()) < coach_export.SIZE_BUDGET
    out = json.loads(text)
    assert "endurance_score" in out["export"]["not_available"]  # the demo has no endurance score


def test_day_without_data_and_missing_splits():
    s = Store(":memory:")
    s.put_activities([(1, "2026-12-18", {"activityId": 1, "startTimeLocal": "2026-12-18 06:00:00",
                                         "activityType": {"typeKey": "running"}, "distance": 5000, "duration": 1500,
                                         "averageSpeed": 3.333})])
    out = coach_export.build(s, 14, NOW)
    assert out["daily"][0] == {"date": "2026-12-06", "no_data": True}
    run = out["activities"][0]
    assert run["laps_missing"] is True and run["pace_min_km"] == "5:00" and run["distance_km"] == 5.0


def test_swim_lengths_compact():
    s = Store(":memory:")
    s.put_activities([(2, "2026-12-18", {"activityId": 2, "startTimeLocal": "2026-12-18 10:18:00",
                                         "activityType": {"typeKey": "lap_swimming"}, "distance": 60,
                                         "poolLength": 2000, "movingDuration": 80})])
    s.put_daily("splits", "2", {"lapDTOs": [
        {"lapIndex": 1, "distance": 60, "duration": 78, "swimStroke": "FREESTYLE", "lengthDTOs": [
            {"duration": 25.04, "totalNumberOfStrokes": 10, "averageHR": 113, "swimStroke": "FREESTYLE"},
            {"duration": 26.4, "totalNumberOfStrokes": 11, "averageHR": 128, "swimStroke": "FREESTYLE"}]},
        {"lapIndex": 2, "distance": 0, "duration": 113.2}]})
    text = coach_export.text(s, 14, NOW)
    swim = json.loads(text)["activities"][0]
    assert swim["pool_m"] == 20 and swim["laps"][1] == {"rest_s": 113}
    assert swim["laps"][0]["lengths"] == [[25.0, 10, 113, "F"], [26.4, 11, 128, "F"]]
    assert '[25.0, 10, 113, "F"]' in text  # one line per length


def test_endpoint(tmp_path):
    from app.config import Settings
    from app.main import create_app

    store = _store()
    app = create_app(Settings(demo_mode=True, sync_interval_minutes=0, db_path=tmp_path / "x.db"), store=store)
    with TestClient(app) as c:
        r = c.get("/api/export/coach?days=14")
        assert r.status_code == 200 and r.headers["content-type"].startswith("application/json")
        assert json.loads(r.text)["export"]["days"] == 14
        assert c.get("/api/status").json()["activities_synced_until"]
