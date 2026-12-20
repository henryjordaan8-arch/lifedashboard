import json
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import garmin_workouts as gw
from app.store import Store

TODAY = date(2026, 12, 20)
BLOCK = {
    "name": "3 x 1.6 km checkpoint", "sport": "run",
    "steps": [
        {"type": "warmup", "time_s": 900},
        {"repeat": 3, "steps": [{"type": "interval", "distance_m": 1600, "pace": ["4:25", "4:18"]},
                                {"type": "recovery", "time_s": 180}]},
        {"type": "cooldown", "time_s": 600},
    ],
}


def html_description(block: dict, indent: int | None = None) -> str:
    text = json.dumps(block, indent=indent).replace('"', "&quot;").replace("\n", "<br>")
    return f"<p>Session notes.</p><p>[garmin]<br>{text}<br>[/garmin]</p>"


def event(uid="ev1", day="2026-12-20", block=BLOCK, **extra):
    return {"id": uid, "uid": uid, "title": "Run", "start": f"{day}T06:00", "description": html_description(block), **extra}


class FakeGarmin:
    def __init__(self, fail_on=None, missing=()):
        self.calls, self.next_id, self.fail_on, self.missing = [], 100, fail_on, set(missing)

    def upload_workout(self, payload):
        self.calls.append(("create", payload["workoutName"]))
        if self.fail_on == "create":
            raise RuntimeError("boom")
        self.next_id += 1
        return {"workoutId": self.next_id}

    def schedule_workout(self, wid, day):
        self.calls.append(("schedule", wid, day))

    def delete_workout(self, wid):
        self.calls.append(("delete", wid))
        if str(wid) in self.missing:
            err = RuntimeError("Not Found")
            err.response = type("R", (), {"status_code": 404})()
            raise err


def row(store, event_id="ev1"):
    return next(r for r in gw.panel(store, TODAY) if r["event_id"] == event_id)


def test_parse_preview_and_conversion():
    w = gw.parse_block(gw.extract_block(html_description(BLOCK, indent=2)))
    assert gw.preview(w) == "Warm-up 15:00 · 3 × [1.60 km at 4:18–4:25/km · Recovery 3:00] · Cool-down 10:00"
    g = gw.to_garmin(w)
    assert g["workoutName"] == "Coach: 3 x 1.6 km checkpoint"
    steps = g["workoutSegments"][0]["workoutSteps"]
    assert [s["stepOrder"] for s in steps] == [1, 2, 5]
    group = steps[1]
    assert group["type"] == "RepeatGroupDTO" and group["numberOfIterations"] == 3
    interval, recovery = group["workoutSteps"]
    assert (interval["stepOrder"], recovery["stepOrder"]) == (3, 4)
    assert interval["targetType"]["workoutTargetTypeKey"] == "pace.zone"
    assert (interval["targetValueOne"], interval["targetValueTwo"]) == (3.774, 3.876)  # 4:25/km, 4:18/km
    assert interval["endCondition"]["conditionTypeKey"] == "distance" and interval["endConditionValue"] == 1600


def test_step_order_runs_through_repeats():
    g = gw.to_garmin(gw.parse_block(json.dumps(BLOCK)))
    orders = []
    for s in g["workoutSegments"][0]["workoutSteps"]:
        orders.append(s["stepOrder"])
        orders += [x["stepOrder"] for x in s.get("workoutSteps", [])]
    assert orders == [1, 2, 3, 4, 5]


@pytest.mark.parametrize("bad, reason", [
    ("not json", "not valid JSON"),
    ('{"name": "x", "sport": "row", "steps": [{"type": "warmup", "time_s": 60}]}', "sport must be"),
    ('{"name": "x", "sport": "run", "steps": [{"type": "warmup"}]}', "exactly one of"),
    ('{"name": "x", "sport": "run", "steps": [{"type": "warmup", "time_s": 60, "distance_m": 400}]}', "exactly one of"),
    ('{"name": "x", "sport": "bike", "steps": [{"type": "interval", "time_s": 60, "pace": ["4:00", "3:50"]}]}', "not pace"),
    ('{"name": "x", "sport": "run", "steps": [{"repeat": 2, "steps": [{"repeat": 2, "steps": []}]}]}', "nested"),
    ('{"name": "x", "sport": "run", "steps": [{"type": "warmup", "time_s": 60, "notes": "' + "x" * 51 + '"}]}', "50 characters"),
])
def test_bad_blocks(bad, reason):
    with pytest.raises(gw.BlockError, match=reason):
        gw.parse_block(bad)


def test_refresh_never_calls_garmin_and_send_flow():
    store = Store(":memory:")
    gw.refresh(store, [event()], TODAY)  # refresh takes no Garmin client at all
    assert row(store)["status"] == "new" and row(store)["action"] == "send"
    g = FakeGarmin()
    res = gw.act(store, lambda: g, "ev1", "send")
    assert res["ok"] and res["message"] == "Scheduled for Sun 20 Dec"
    assert g.calls == [("create", "Coach: 3 x 1.6 km checkpoint"), ("schedule", 101, "2026-12-20")]
    assert row(store)["status"] == "sent" and row(store)["action"] is None
    log = gw.log_entries(store)
    assert {e["action"] for e in log} == {"send:create", "send:schedule"} and all(e["event_id"] == "ev1" for e in log)


def test_whitespace_edit_stays_sent_real_edit_changes_and_update_replaces():
    store, g = Store(":memory:"), FakeGarmin()
    gw.refresh(store, [event()], TODAY)
    gw.act(store, lambda: g, "ev1", "send")
    reformatted = {"steps": BLOCK["steps"], "sport": "run", "name": "3 x 1.6 km checkpoint"}  # key order only
    gw.refresh(store, [{**event(), "description": html_description(reformatted, indent=4)}], TODAY)
    assert row(store)["status"] == "sent"
    edited = {**BLOCK, "name": "3 x 1.6 km checkpoint v2"}
    gw.refresh(store, [event(block=edited)], TODAY)
    assert row(store)["status"] == "changed" and row(store)["action"] == "update"
    g.calls.clear()
    assert gw.act(store, lambda: g, "ev1", "update")["ok"]
    assert g.calls == [("delete", "101"), ("create", "Coach: 3 x 1.6 km checkpoint v2"), ("schedule", 102, "2026-12-20")]
    assert row(store)["status"] == "sent" and row(store)["garmin_workout_id"] == "102"


def test_moved_event_changes_and_reschedules():
    store, g = Store(":memory:"), FakeGarmin()
    gw.refresh(store, [event()], TODAY)
    gw.act(store, lambda: g, "ev1", "send")
    gw.refresh(store, [event(day="2026-12-22")], TODAY)
    assert row(store)["status"] == "changed"
    gw.act(store, lambda: g, "ev1", "update")
    assert g.calls[-1] == ("schedule", 102, "2026-12-22")


def test_removed_needs_confirm_and_404_counts_as_deleted():
    store, g = Store(":memory:"), FakeGarmin(missing={"101"})
    gw.refresh(store, [event()], TODAY)
    gw.act(store, lambda: g, "ev1", "send")
    gw.refresh(store, [], TODAY)
    assert row(store)["status"] == "removed" and row(store)["action"] == "delete"
    assert not gw.act(store, lambda: g, "ev1", "delete")["ok"]  # no confirmation
    assert gw.act(store, lambda: g, "ev1", "delete", confirm=True)["ok"]  # deleted by hand in Garmin: 404 is fine
    assert gw.panel(store, TODAY) == []


def test_never_sent_event_that_disappears_is_forgotten():
    store = Store(":memory:")
    gw.refresh(store, [event()], TODAY)
    gw.refresh(store, [], TODAY)
    assert gw.panel(store, TODAY) == []


def test_broken_block_is_an_error_and_others_still_work():
    store, g = Store(":memory:"), FakeGarmin()
    broken = {**event("bad"), "description": "[garmin]{oops[/garmin]"}
    gw.refresh(store, [broken, event("ok")], TODAY)
    bad = row(store, "bad")
    assert bad["status"] == "error" and "not valid JSON" in bad["error"] and bad["action"] is None
    res = gw.send_new(store, lambda: g, TODAY)
    assert res["ok"] and res["sent"] == 1


def test_garmin_failure_and_login_needed():
    store = Store(":memory:")
    gw.refresh(store, [event()], TODAY)
    res = gw.act(store, lambda: FakeGarmin(fail_on="create"), "ev1", "send")
    assert not res["ok"] and row(store)["status"] == "error" and row(store)["action"] == "retry"

    def expired():
        raise RuntimeError("tokens expired")

    res = gw.act(store, expired, "ev1", "retry")
    assert res == {"ok": False, "message": "Garmin login needed"}
    assert gw.act(store, lambda: FakeGarmin(), "ev1", "retry")["ok"]


def test_past_not_sent_has_no_button():
    store = Store(":memory:")
    gw.refresh(store, [event(day="2026-12-18")], TODAY)
    r = row(store)
    assert r["status"] == "past" and r["action"] is None


def test_endpoints_in_demo(tmp_path):
    from app.config import Settings
    from app.main import create_app

    app = create_app(Settings(demo_mode=True, sync_interval_minutes=0, db_path=tmp_path / "x.db"), store=Store(":memory:"))
    with TestClient(app) as c:
        c.post("/api/sync")  # let the demo seeding finish before using the store
        rows = c.get("/api/garmin-workouts").json()["rows"]
        assert {r["status"] for r in rows} >= {"new", "error"}
        run = next(r for r in rows if r["sport"] == "run")
        res = c.post(f"/api/garmin-workouts/{run['event_id']}/send").json()
        assert res["ok"]
        assert c.request("DELETE", f"/api/garmin-workouts/{run['event_id']}", json={"confirm": False}).json()["ok"] is False
        text = json.dumps(c.get("/api/garmin-workouts").json()).lower()
        assert "token" not in text and "password" not in text
