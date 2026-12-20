# Lifedashboard: calendar to Garmin workouts spec

Dec 20, 2026 · \@hj

## Goal and safety rules

The coach writes structured workouts into training events in the AI
Google Calendar. Lifedashboard's calendar sync finds them and lists them
in a **Garmin workouts** panel. A workout reaches Garmin Connect, and
from there the watch, **only when Henry presses a button in the app**.

-   **Calendar sync is read-only.** It parses events and updates the
    local list. It never calls a Garmin write endpoint.

-   **Only button handlers write to Garmin:** Send, Send all new, Update
    on Garmin, Delete from Garmin. Deletes need a confirmation dialog.

-   **The app touches only workouts it created.** It tracks them by
    stored Garmin workout id, and names them with the prefix "Coach: ".

-   **Source:** the AI calendar only (the calendar id configured in the
    app), events from today to 14 days ahead.

-   **No new credentials.** It reuses the existing Garmin session the
    data sync already uses. Never log or display tokens.

-   **Audit log:** every send, update and delete is written to a local
    log with timestamp, event id, Garmin workout id and result.

## User flow

1.  Calendar sync runs as it does today and refreshes the **Garmin
    workouts** panel.

2.  The panel lists every workout found, sorted by date, with its status
    and one action button.

3.  Tapping a row opens a **preview**: date, sport, name, and the steps
    in plain words (for example "Warm-up 15:00 · 3 × \[1.60 km at
    4:18--4:25/km · Recovery 3:00\] · Cool-down 10:00").

4.  Henry presses the button. The app calls Garmin, shows the result
    ("Scheduled for Sun 20 Dec") and updates the status.

5.  The watch gets the workout at its next sync with Garmin Connect.

  --------------------------------------------------------------------------
  Status    When                        Button      What the button does
  --------- --------------------------- ----------- ------------------------
  New       Block found, never sent     **Send**    Create the workout and
                                                    schedule it on the event
                                                    date

  Changed   Sent before, but the        **Update on Delete the old workout,
            block's content or the      Garmin**    create and schedule the
            event date has changed                  new one
            since                                   

  Removed   Sent before, but the event  **Delete    Confirm, then delete the
            or its block is gone or     from        workout (which removes
            cancelled                   Garmin**    its schedule)

  Sent      On Garmin and matches the   none        
            calendar                                

  Error     The block can't be parsed,  **Retry**   Show the reason in the
            or the last Garmin call     (Garmin     row
            failed                      errors      
                                        only)       
  --------------------------------------------------------------------------

At the top of the panel: **Send all new** (sends every New row after one
confirmation) and the time of the last calendar sync.

## Calendar block format

The workout sits at the end of the event description, between \[garmin\]
and \[/garmin\], as one JSON object. The readable session description
stays above it. **The schedule date is the event's start date**, so
moving the event in Google Calendar moves the workout (status becomes
Changed).

{\
\"name\": \"3 x 1.6 km checkpoint\",\
\"sport\": \"run\",\
\"steps\": \[\
{\"type\": \"warmup\", \"time_s\": 900},\
{\"repeat\": 3, \"steps\": \[\
{\"type\": \"interval\", \"distance_m\": 1600, \"pace\": \[\"4:25\",
\"4:18\"\]},\
{\"type\": \"recovery\", \"time_s\": 180}\
\]},\
{\"type\": \"cooldown\", \"time_s\": 600}\
\]\
}

  --------------------------------------------------------------------------
  Field                Values                              Notes
  -------------------- ----------------------------------- -----------------
  name                 text                                Sent to Garmin as
                                                           "Coach: \<name\>"

  sport                run, bike, swim                     

  steps\[\].type       warmup, cooldown, interval,         
                       recovery, rest                      

  steps\[\].repeat +   whole number + nested steps         One level of
  steps                                                    nesting is enough

  End condition (one   time_s, distance_m, or              
  per step)            \"lap_button\": true                

  Target (optional,    pace: \["slow m:ss", "fast m:ss"\]  No target = open
  one per step)        per km (run) or per 100 m (swim);   step
                       hr: \[low, high\] bpm; power:       
                       \[low, high\] W; cadence: \[low,    
                       high\]                              

  notes (optional, per text, up to 50 characters           Shown on the
  step)                                                    watch if Garmin
                                                           supports step
                                                           notes
  --------------------------------------------------------------------------

**Parsing:** Google may return the description as HTML. Strip tags,
decode entities (&quot;, &amp;, \<br\> to newline), then take the text
between the markers. Validate against this schema. If it fails, set
status Error with the reason.

## Conversion to Garmin's workout format

Garmin's workout API is unofficial and undocumented. **Before coding the
mapper, build one workout by hand in Garmin Connect** (warm-up, a repeat
with a pace-target interval and a recovery, cool-down), fetch it with
GET /workout-service/workout/{id}, and copy its exact field names and
the order of the target bounds. The ids below are the commonly seen
values.

  -----------------------------------------------------------------------
  Coach field       Garmin field            Value
  ----------------- ----------------------- -----------------------------
  sport run / bike  sportType (workout and  {sportTypeId: 1,
  / swim            segment)                sportTypeKey: \"running\"} /
                                            {2, \"cycling\"} / {4,
                                            \"swimming\"}

  step warmup /     stepType                1 warmup / 2 cooldown / 3
  cooldown /                                interval / 4 recovery / 5
  interval /                                rest
  recovery / rest                           

  repeat            RepeatGroupDTO with     nested workoutSteps
                    stepType 6 repeat,      
                    numberOfIterations,     
                    endCondition 7          
                    iterations              

  lap_button /      endCondition +          1 lap.button / 2 time (s) / 3
  time_s /          endConditionValue       distance (m)
  distance_m                                

  no target / power targetType +            1 no.target / 2 power.zone
  / cadence / hr /  targetValueOne /        (W) / 3 cadence (rpm, spm) /
  pace              targetValueTwo          4 heart.rate.zone (bpm) / 6
                                            pace.zone (m/s)

  notes             description on the step if accepted
  -----------------------------------------------------------------------

**Pace conversion:** speed in m/s = 1000 ÷ seconds per km (swim: 100 ÷
seconds per 100 m). For example 4:18/km = 1000 ÷ 258 = 3.876 m/s, and
4:25/km = 3.774 m/s. Check against the hand-built workout which bound
goes in targetValueOne.

Every executable step is \"type\": \"ExecutableStepDTO\" with a running
stepOrder across the whole workout, including steps inside repeat
groups. The whole workout is one segment (segmentOrder: 1).

## Backend

**Local endpoints** (FastAPI, same auth as the rest of the app):

  ----------------------------------------------------------------------------------------
  Endpoint                                 Calls Garmin? Does
  ---------------------------------------- ------------- ---------------------------------
  GET /api/garmin-workouts                 No            Returns the panel rows: event id,
                                                         date, name, sport, status,
                                                         preview text, error

  POST                                     Yes           Convert, create, schedule. Status
  /api/garmin-workouts/{event_id}/send                   → Sent

  POST /api/garmin-workouts/send-new       Yes           Send every New row, one at a
                                                         time, stopping on the first error

  POST                                     Yes           Delete the stored workout id,
  /api/garmin-workouts/{event_id}/update                 then create and schedule again

  DELETE /api/garmin-workouts/{event_id}   Yes           Delete the stored workout id.
                                                         Body must include \"confirm\":
                                                         true
  ----------------------------------------------------------------------------------------

**Garmin calls** (through the existing authenticated garth /
garminconnect client, never a new login):

-   Create: POST /workout-service/workout with the converted JSON. The
    response contains workoutId.

-   Schedule: POST /workout-service/schedule/{workoutId} with {\"date\":
    \"YYYY-MM-DD\"}.

-   Delete: DELETE /workout-service/workout/{workoutId}. Deleting the
    workout also removes its calendar entry.

-   Read (testing only): GET /workout-service/workout/{workoutId}.

**Storage:** new SQLite table garmin_workouts.

  -----------------------------------------------------------------------
  Column                    Holds
  ------------------------- ---------------------------------------------
  event_id                  Google Calendar event id (primary key)

  event_date                Date the workout was scheduled for

  block_hash                SHA-256 of the normalised block JSON

  garmin_workout_id         Id Garmin returned, null until sent

  status                    new, sent, changed, removed, error

  last_error                Text of the last parse or Garmin error

  sent_at, updated_at       Timestamps
  -----------------------------------------------------------------------

The calendar sync only writes this table: it inserts New rows, and marks
Changed when the hash or date differs, or Removed when the event is
gone. Status moves to Sent only after Garmin confirms.

## Edge cases and acceptance checklist

**Edge cases**

-   Two events with blocks on the same day (the Thursday bike Option A
    and B): list both. Henry sends the one he wants, or both.

-   An event moved to a date in the past: status Removed is not
    automatic. Show it as "Past, not sent" with no button.

-   A workout deleted by hand in Garmin Connect: on Update or Delete,
    treat a 404 from Garmin as already deleted and carry on.

-   Garmin session expired: show "Garmin login needed" and send nothing.
    Don't retry in a loop.

-   Block edited but the hash is unchanged (whitespace only): normalise
    the JSON before hashing so this stays Sent.

-   Events without a block are ignored completely.

**Acceptance checklist**

-   [ ] Running the calendar sync with New workouts listed makes **no**
    Garmin write calls (check the log)

-   [ ] Send creates a workout named "Coach: ..." in Garmin Connect,
    scheduled on the event date, with correct steps, distances, times
    and pace targets

-   [ ] The workout appears on the watch after a watch sync and runs
    with pace alerts

-   [ ] Editing the block in Google Calendar shows Changed; Update
    replaces the workout, with no duplicate left behind

-   [ ] Moving the event to another date shows Changed; Update
    reschedules it

-   [ ] Deleting the event shows Removed; Delete asks for confirmation
    and removes the workout

-   [ ] A broken block shows Error with a readable reason and doesn't
    stop other rows

-   [ ] No tokens or passwords appear in logs, responses or the UI

**Test workout:** the AI calendar event "3 × 1.6 km checkpoint" on Sun
20 Dec 2026 already carries a \[garmin\] block.

## As built

-   **Desktop:** the coach calendar goes in `GCAL_COACH_ICS_URLS` in `backend/.env` (its events
    still show on the dashboard like `GCAL_ICS_URLS`). Code: `backend/app/garmin_workouts.py`,
    endpoints in `backend/app/main.py`, panel on the **Today** tab.
-   **Phone app:** the coach calendar's line in **⋯ → Google Calendar** starts with `coach:`.
    The same logic runs on the phone (`frontend/src/mobile/garminWorkouts.ts`, routes in
    `local.ts`), writing to Garmin with the app's own Garmin login; the table and the audit log
    live on the phone. Panel: **Fitness → Training**.
-   The event id is the calendar event's iCal `UID`, so moving an event keeps its row (Changed).
-   Ids used (verify against a hand-built workout, as above): sport running 1 / cycling 2 /
    swimming 4; end condition lap.button 1 / time 2 / distance 3 / iterations 7; target
    no.target 1 / power.zone 2 / cadence 3 / heart.rate.zone 4 / pace.zone 6. For pace,
    `targetValueOne` is the slower speed (m/s) and `targetValueTwo` the faster one.
