# Lifedashboard: 4-week coach export spec

Dec 19, 2026 · \@hj

## Goal

Add an **"Export for coach (4 weeks)"** button to Lifedashboard. It
builds one compact JSON text block from the local SQLite database and
copies it to the clipboard, ready to paste into a Claude chat for
training analysis.

-   **When:** run the export after a Garmin sync, so the data is
    complete. Show activities_synced_until next to the button, and warn
    if it is older than today.

-   **Window:** the last 28 days up to and including today (local time,
    Africa/Johannesburg). Optional dropdown for 14 / 28 / 56 days,
    default 28.

-   **Reader:** an AI coach that writes in-depth status reports:
    training load and status, fitness trends, recovery, every session
    lap by lap, and swim technique. Include every data point listed
    below whenever it's stored. Leave out only GPS tracks and
    second-by-second samples.

-   **Size:** aim for under about 400 KB so it pastes into a chat in one
    go. Round numbers (rules in the next section), skip nulls, use
    compact arrays where this spec says so. If the paste is too big, a
    **Download .json** button next to it lets the file be attached
    instead.

-   **Privacy:** never include the Garmin password, OAuth tokens,
    session secrets, API keys, the email address, or GPS coordinates.

-   **Read-only:** the export only reads the database. It never triggers
    a sync or writes anything.

## Output format

One JSON object, pretty-printed with 1-space indent, wrapped in a fenced
\`\`\`json block so it pastes cleanly. Top-level keys, in this order:

  ------------------------------------------------------------------------
  Key            Type     Holds
  -------------- -------- ------------------------------------------------
  export         object   generated_at (local ISO time), window_start,
                          window_end (YYYY-MM-DD), days, timezone,
                          activities_synced_until (from table meta),
                          schema_version = "coach-export-1"

  athlete        object   birth_date, height_cm, weight_kg (latest),
                          hr_max, lthr, ftp_w, hr_zones (5 lower bounds,
                          bpm), power_zones if stored

  fitness        object   VO2 max, lactate threshold, FTP and
                          race-prediction history in the window (see
                          Fitness metrics)

  daily          array    One object per calendar day, oldest first (see
                          Daily wellness)

  activities     array    One object per activity, oldest first, each with
                          its laps (see Activities and Laps)
  ------------------------------------------------------------------------

**Units and rounding** (always use these names, so the reader never has
to guess units):

  ------------------------------------------------------------------------
  Measure           Field suffix                   Rounding
  ----------------- ------------------------------ -----------------------
  Distance          \_m for laps and lengths, \_km whole m; km to 2
                    for activity totals            decimals

  Time              \_s                            whole seconds

  Run pace          pace_min_km as "m:ss" text     nearest second

  Swim pace         pace_min_100m as "m:ss" text   nearest second

  Bike speed        speed_kmh                      1 decimal

  Heart rate        \_bpm                          whole number

  Power             \_w                            whole number

  Cadence           cadence_spm (run) /            whole number
                    cadence_rpm (bike) /           
                    stroke_rate_spm (swim)         

  Elevation         elev_gain_m, elev_loss_m       whole m

  Temperature       temp_c                         whole °C

  Ground contact,   gct_ms, vo_cm, stride_m        whole ms; 1 decimal cm;
  vertical                                         2 decimals m
  oscillation,                                     
  stride                                           
  ------------------------------------------------------------------------

Leave out any field that is null, zero-because-missing or not recorded.
Never output an empty object or array; drop the key instead.

## Activities

Include **every** activity in the window: runs, bikes, swims, strength,
walks, paddle and anything else. Source: table activities, column
payload (Garmin activity JSON), filtered on startTimeLocal. The Garmin
key names below are the usual ones; check them against a real payload
and map any that differ.

**Every activity**

  -----------------------------------------------------------------------------
  Export field          Garmin key                          Note
  --------------------- ----------------------------------- -------------------
  id                    activityId                          

  start_local           startTimeLocal                      "YYYY-MM-DD HH:MM"

  type                  activityType.typeKey                e.g. running,
                                                            lap_swimming,
                                                            cycling,
                                                            indoor_cycling,
                                                            strength_training

  name                  activityName                        

  distance_km           distance (m)                        ÷ 1000

  duration_s, moving_s, duration, movingDuration,           
  elapsed_s             elapsedDuration                     

  avg_hr_bpm,           averageHR, maxHR                    
  max_hr_bpm                                                

  hr_zone_s             hrTimeInZone_1 ... hrTimeInZone_5   array of 5, seconds
                                                            per zone

  aerobic_te,           aerobicTrainingEffect,              1 decimal
  anaerobic_te,         anaerobicTrainingEffect,            
  te_label              trainingEffectLabel                 

  load                  activityTrainingLoad                whole number

  calories              calories                            

  body_battery_change   differenceBodyBattery               

  sweat_loss_ml         waterEstimated                      

  temp_min_c,           minTemperature, maxTemperature      
  temp_max_c                                                

  rpe, feel             directWorkoutRpe, directWorkoutFeel if logged on the
                                                            watch

  workout_name          structured workout name, if one was 
                        used                                
  -----------------------------------------------------------------------------

**Runs** (running, trail_running, treadmill_running) add:

  -------------------------------------------------------------------------
  Export field                      Garmin key
  --------------------------------- ---------------------------------------
  pace_min_km                       from averageSpeed (m/s)

  elev_gain_m, elev_loss_m          elevationGain, elevationLoss

  cadence_spm                       averageRunningCadenceInStepsPerMinute

  gct_ms, vo_cm, stride_m,          avgGroundContactTime,
  vertical_ratio_pct                avgVerticalOscillation, avgStrideLength
                                    (cm → m), avgVerticalRatio

  avg_power_w                       avgPower (running power, if present)
  -------------------------------------------------------------------------

**Bikes** (cycling, indoor_cycling, virtual_ride) add: speed_kmh (from
averageSpeed), avg_power_w (avgPower), max_power_w (maxPower), np_w
(normPower), max_20min_w (max20MinPower), cadence_rpm
(averageBikingCadenceInRevPerMinute), elev_gain_m.

**Swims** (lap_swimming, open_water_swimming) add: pool_m (poolLength is
in **cm**, ÷ 100), pace_min_100m (moving pace), swolf (averageSwolf),
active_lengths (activeLengths), strokes (totalNumberOfStrokes),
stroke_rate_spm (averageSwimCadenceInStrokesPerMinute).

**Strength** (strength_training) adds: total_sets, total_reps, and
exercises = list of {category, sets, reps, max_weight_kg} from
summarizedExerciseSets, if stored.

**Walks and other activities:** the "every activity" fields only.

**Status fields for every activity**, where Garmin stores them:

  ---------------------------------------------------------------------------
  Export field            Garmin key                    Why it matters
  ----------------------- ----------------------------- ---------------------
  perf_condition_start,   firstPerformanceCondition /   Freshness and fade
  perf_condition_end      performance condition at      within a session
                          start and end, if stored      

  stamina_start_pct,      beginPotentialStamina,        How much the session
  stamina_end_pct         endPotentialStamina           drained

  recovery_time_h         recovery time after the       Readiness for the
                          activity                      next quality day

  resp_rate_avg,          avgRespirationRate,           Effort check
  resp_rate_max           maxRespirationRate            alongside HR

  load_focus              trainingEffectLabel plus the  Balance of the
                          low aerobic / high aerobic /  training mix
                          anaerobic split, if stored    

  vo2max_after            vO2MaxValue                   Garmin's estimate
                                                        from this session

  hr_zone_bounds_bpm      zone bounds used for          Confirms which zones
                          hr_zone_s                     were applied

  power_zone_s            powerTimeInZone_1 ... \_5     Time in power zones
                          (bikes)                       

  device, hr_source       device name and whether HR    Data quality,
                          came from the chest strap or  especially for swims
                          the wrist                     

  notes                   activity description or       Context such as heat,
                          notes, if typed               hills or how it felt
  ---------------------------------------------------------------------------

## Laps and splits

Every run, bike and swim carries a laps array, in order. Source: table
daily where kind = \'splits\' and day = the activity id; laps are in
payload.lapDTOs. Laps are what the coach uses for interval reps, tempo
blocks, warm-ups and cool-downs, so never merge or drop them.

**Run and bike laps**

  ---------------------------------------------------------------------------
  Export field         Garmin lap key                       Runs      Bikes
  -------------------- ------------------------------------ --------- -------
  n                    lapIndex                             yes       yes

  type                 intensityType (WARMUP, ACTIVE, REST, yes       yes
                       RECOVERY, COOLDOWN), if present                

  step                 workout step name or wktStepIndex,   yes       yes
                       if a structured workout was used               

  distance_m           distance                             yes       yes

  duration_s, moving_s duration, movingDuration             yes       yes

  pace_min_km          from averageSpeed                    yes       

  speed_kmh            from averageSpeed                              yes

  avg_hr_bpm,          averageHR, maxHR                     yes       yes
  max_hr_bpm                                                          

  elev_gain_m,         elevationGain, elevationLoss         yes       yes
  elev_loss_m                                                         

  cadence_spm          averageRunCadence                    yes       

  cadence_rpm          averageBikeCadence                             yes

  gct_ms, vo_cm,       groundContactTime,                   yes       
  stride_m,            verticalOscillation, strideLength              
  vertical_ratio_pct   (cm → m), verticalRatio                        

  avg_power_w, np_w,   averagePower, normalizedPower,       if        yes
  max_power_w          maxPower                             present   
  ---------------------------------------------------------------------------

**Swim laps** (one per interval between rests). A rest lap has distance
0: export it as {\"rest_s\": \<duration\>} so the coach sees the rest
intervals.

  -----------------------------------------------------------------------
  Export field              Garmin lap key
  ------------------------- ---------------------------------------------
  n                         lapIndex

  stroke                    swimStroke (FREESTYLE, BREASTSTROKE, MIXED,
                            DRILL, ...)

  distance_m, duration_s    distance, duration

  pace_min_100m             duration ÷ distance × 100

  avg_hr_bpm, max_hr_bpm    averageHR, maxHR

  swolf                     averageSWOLF

  strokes_per_length        averageStrokes (1 decimal)

  stroke_rate_spm           averageSwimCadence

  lengths                   the lap's lengthDTOs, each as a compact array
                            \[duration_s (1 decimal), strokes,
                            avg_hr_bpm, stroke\] with stroke as F/B/K/D/M
  -----------------------------------------------------------------------

The per-length arrays matter: they show pacing within a set, the
difference between the two ends of the pool, and stroke count per
length. Keep them compact as arrays, not objects, to save space.

**Strength:** no laps. **Walks and other activities:** laps not needed.

## Daily wellness

One object per calendar day in the window, oldest first, keyed by date
(YYYY-MM-DD). Source: table daily, where day = the date and kind is hrv,
sleep, stats or readiness. Sleep and HRV belong to the **night that ends
on that date** (the morning of date), as Garmin stores them.

  ---------------------------------------------------------------------------
  Group       Export field          Garmin source (kind → key)
  ----------- --------------------- -----------------------------------------
  HRV         hrv_ms                hrv → hrvSummary.lastNightAvg

  HRV         hrv_7d_ms             hrv → hrvSummary.weeklyAvg

  HRV         hrv_status            hrv → hrvSummary.status (BALANCED,
                                    UNBALANCED, LOW, ...)

  HRV         hrv_baseline_ms       hrv → hrvSummary.baseline low and high,
                                    as \[low, high\]

  Sleep       sleep_h               sleep → dailySleepDTO.sleepTimeSeconds ÷
                                    3600, 2 decimals

  Sleep       sleep_score           sleep →
                                    dailySleepDTO.sleepScores.overall.value

  Sleep       bed_local, wake_local sleep → sleepStartTimestampLocal,
                                    sleepEndTimestampLocal, as "HH:MM"

  Sleep       deep_h, rem_h,        sleep → deepSleepSeconds,
              light_h, awake_h      remSleepSeconds, lightSleepSeconds,
                                    awakeSleepSeconds ÷ 3600

  Sleep       resp_rate             sleep → averageRespirationValue

  Heart       rhr_bpm               stats → restingHeartRate

  Body        bb_high, bb_low,      stats → bodyBatteryHighestValue,
  Battery     bb_charged,           bodyBatteryLowestValue,
              bb_drained            bodyBatteryChargedValue,
                                    bodyBatteryDrainedValue

  Stress      stress_avg,           stats → averageStressLevel,
              stress_max            maxStressLevel

  Activity    steps                 stats → totalSteps

  Activity    kcal_total,           stats → totalKilocalories,
              kcal_active           activeKilocalories

  Activity    intensity_min         stats → moderateIntensityMinutes + 2 ×
                                    vigorousIntensityMinutes

  Readiness   readiness,            readiness → score, level
              readiness_level       

  Weight      weight_kg             weight → the day's weigh-in, if any
  ---------------------------------------------------------------------------

If a whole day has no data, still output {\"date\": \"...\",
\"no_data\": true}. A gap is useful information, for example a night
without the watch.

**Extra daily fields**, where stored:

  -----------------------------------------------------------------------
  Export field            Garmin source (kind → key)
  ----------------------- -----------------------------------------------
  sleep_stress_avg        sleep → avgSleepStress

  sleep_hr_avg_bpm        sleep → average sleeping HR

  sleep_hrv_readings      hrv → overnight readings, as \[\[\"HH:MM\",
                          ms\], ...\] every 5 min, optional, can be large

  spo2_avg, spo2_low      stats or sleep → averageSpO2, lowestSpO2

  resp_waking_avg         stats → average waking respiration

  readiness_factors       readiness → sleep, recovery time, acute load,
                          HRV, stress history and sleep history factors,
                          each as {value, pct}

  stress_minutes          stats → rest / low / medium / high stress
                          durations, in minutes

  floors_up               stats → floorsAscended

  training_status         training status that day (see Fitness metrics)
  -----------------------------------------------------------------------

## Fitness metrics

The fitness object holds the slower-moving Garmin estimates. For each
one, output the **latest value plus every change inside the window** as
a history array of \[date, value\], so the coach can see the trend. Also
give the latest value from before the window as a baseline.

  -----------------------------------------------------------------------
  Export field     Garmin source (daily kind)            Value
  ---------------- ------------------------------------- ----------------
  vo2max_run       maxmetrics → running VO2 max          1 decimal
                   (generic.vo2MaxPreciseValue)          

  vo2max_bike      maxmetrics → cycling VO2 max          1 decimal
                   (cycling.vo2MaxPreciseValue)          

  lt_hr_bpm,       lt → lactate threshold HR and speed   pace as "m:ss"
  lt_pace_min_km                                         

  ftp_w            ftp → functional threshold power      whole W

  race_pred_s      racepred → {5k, 10k, half, marathon}  latest + history
                   in seconds                            of the 5k only

  weight_kg        weight → latest weigh-in and its date 1 decimal

  gear             gear → shoe name and total km, for    optional
                   shoes used in the window              
  -----------------------------------------------------------------------

If a metric has no stored value, leave it out. Don't fall back to a
profile default (for example the profile weight of 88 kg) without
labelling it \"source\": \"profile\".

**Training status and load**, with a daily value for every day in the
window under fitness.daily_load, as \[date, ...\] arrays:

  --------------------------------------------------------------------------
  Export field            Garmin source                        Note
  ----------------------- ------------------------------------ -------------
  training_status         training status (PRODUCTIVE,         daily
                          MAINTAINING, RECOVERY, UNPRODUCTIVE, 
                          DETRAINING, PEAKING, OVERREACHING,   
                          STRAINED)                            

  acute_load              7-day acute training load            daily

  chronic_load            28-day chronic load                  daily, if
                                                               stored

  acwr                    acute : chronic workload ratio and   daily
                          its status (LOW, OPTIMAL, HIGH, VERY 
                          HIGH)                                

  load_focus_4wk          low aerobic / high aerobic /         latest
                          anaerobic load totals and Garmin's   
                          target ranges                        

  vo2max_trend            VO2 max feedback (improving, steady, latest
                          declining)                           

  heat_acclimation_pct,   acclimation fields from training     daily, if
  altitude_acclimation    status                               stored

  endurance_score,        endurance and hill scores            latest +
  hill_score                                                   history

  recovery_time_h         recovery advisor hours remaining at  latest
                          the latest sync                      
  --------------------------------------------------------------------------

If the app doesn't sync these yet (for example training status or
endurance score), list the missing ones in export.not_available so the
coach knows what's missing, and add them to the sync later.

## Example output

Shortened to one day, one run and one swim. The values are illustrative,
from the real sessions on 27 Nov and 2 Dec 2026.

{\
\"export\": {\"schema_version\": \"coach-export-1\", \"generated_at\":
\"2026-12-19 18:05\", \"timezone\": \"Africa/Johannesburg\",\
\"window_start\": \"2026-11-22\", \"window_end\": \"2026-12-19\",
\"days\": 28, \"activities_synced_until\": \"2026-12-19\",\
\"not_available\": \[\"endurance_score\", \"hill_score\"\]},\
\"athlete\": {\"birth_date\": \"2000-08-18\", \"height_cm\": 189,
\"weight_kg\": 93.0, \"hr_max\": 199, \"lthr\": 176, \"ftp_w\": 210,\
\"hr_zones\": \[115, 141, 157, 171, 177\]},\
\"fitness\": {\
\"vo2max_run\": {\"latest\": 48.7, \"baseline\": 48.6, \"history\":
\[\[\"2026-11-27\", 48.7\]\]},\
\"race_pred_s\": {\"latest\": {\"5k\": 1227, \"10k\": 2580},
\"history_5k\": \[\[\"2026-11-22\", 1227\]\]},\
\"daily_load\": \[\[\"2026-11-27\", {\"training_status\":
\"PRODUCTIVE\", \"acute_load\": 520, \"acwr\": 1.1, \"acwr_status\":
\"OPTIMAL\"}\]\]\
},\
\"daily\": \[\
{\"date\": \"2026-11-27\", \"hrv_ms\": 59, \"hrv_7d_ms\": 57,
\"hrv_status\": \"BALANCED\", \"hrv_baseline_ms\": \[52, 65\],\
\"sleep_h\": 7.4, \"sleep_score\": 89, \"bed_local\": \"22:31\",
\"wake_local\": \"05:50\", \"deep_h\": 1.2, \"rem_h\": 1.6,\
\"rhr_bpm\": 43, \"bb_high\": 98, \"bb_low\": 22, \"stress_avg\": 24,
\"steps\": 11840, \"kcal_total\": 3210}\
\],\
\"activities\": \[\
{\"id\": 25100000000, \"start_local\": \"2026-11-27 06:07\", \"type\":
\"running\", \"name\": \"Tempo\",\
\"distance_km\": 6.27, \"duration_s\": 2280, \"avg_hr_bpm\": 152,
\"max_hr_bpm\": 175, \"pace_min_km\": \"6:04\",\
\"hr_zone_s\": \[456, 552, 882, 300, 0\], \"aerobic_te\": 3.3,
\"anaerobic_te\": 0.0, \"te_label\": \"TEMPO\", \"load\": 98,\
\"temp_min_c\": 23, \"temp_max_c\": 30, \"elev_gain_m\": 48,
\"elev_loss_m\": 45, \"cadence_spm\": 168, \"hr_source\": \"HRM 600\",\
\"laps\": \[\
{\"n\": 3, \"type\": \"ACTIVE\", \"distance_m\": 1000, \"duration_s\":
307, \"pace_min_km\": \"5:07\", \"avg_hr_bpm\": 153,\
\"max_hr_bpm\": 160, \"elev_gain_m\": 4, \"elev_loss_m\": 12,
\"cadence_spm\": 169, \"gct_ms\": 262, \"vo_cm\": 8.6, \"stride_m\":
1.16}\
\]},\
{\"id\": 25266472949, \"start_local\": \"2026-12-02 10:18\", \"type\":
\"lap_swimming\", \"name\": \"Pool Swim\",\
\"distance_km\": 1.64, \"duration_s\": 3162, \"moving_s\": 2190,
\"avg_hr_bpm\": 125, \"pool_m\": 20, \"swolf\": 37, \"load\": 31,\
\"laps\": \[\
{\"n\": 9, \"stroke\": \"MIXED\", \"distance_m\": 480, \"duration_s\":
615, \"pace_min_100m\": \"2:08\", \"avg_hr_bpm\": 135,\
\"max_hr_bpm\": 149, \"swolf\": 35, \"strokes_per_length\": 9.3,
\"stroke_rate_spm\": 22,\
\"lengths\": \[\[20.0, 10, 113, \"F\"\], \[30.4, 9, 128, \"F\"\],
\[27.4, 11, 132, \"F\"\]\]},\
{\"rest_s\": 113}\
\]}\
\]\
}

## Implementation notes

Build it as one backend endpoint plus one button. The data already sits
in backend/data/lifedashboard.sqlite3, so this needs no new Garmin
calls, except for any status fields the sync doesn't fetch yet.

**Where the data lives**

  ----------------------------------------------------------------------------
  Table        Key                        Holds
  ------------ -------------------------- ------------------------------------
  meta         activities_synced_until,   Freshness of the sync
               extras_synced_until        

  activities   id, day, payload           One Garmin activity JSON per row

  daily        kind + day                 day is a date for hrv, sleep, stats,
                                          readiness, maxmetrics, racepred,
                                          ftp, lt, weight and gear; it is the
                                          **activity id** for kind =
                                          \'splits\'
  ----------------------------------------------------------------------------

**Build steps**

1.  Add GET /api/export/coach?days=28 in the FastAPI backend. It returns
    the JSON text described above, with the same auth as the other
    endpoints.

2.  Select activities whose startTimeLocal falls inside the window. Join
    each to its splits row by activity id.

3.  Select daily rows for each date in the window, and the latest rows
    from before the window for the fitness baselines.

4.  Map fields with one small function per section, using the field
    names in this spec exactly. Drop nulls, and apply the rounding
    rules.

5.  List any field the sync doesn't store yet in export.not_available.

6.  In the UI, add an **Export for coach** button with a 14 / 28 /
    56-day selector (default 28). It shows the last-sync date and a
    warning if the sync is older than today. On click: copy the result
    wrapped in a \`\`\`json fence to the clipboard, show the size in KB
    and \"Copied\", and offer **Download .json** as a fallback.

7.  The same button should work in the phone dashboard app, if it reads
    the same backend.

**Edge cases**

-   Activities with no splits row: export them without laps and add
    \"laps_missing\": true.

-   Pool swims with no length data: keep the laps, leave out lengths.

-   Multisport or manual activities: export the summary fields that
    exist.

-   Days with no data: keep {\"date\": \"...\", \"no_data\": true}.

-   Duplicate activities (same start time and type): keep one.

-   Times are local throughout. Never mix UTC and local in one export.

**Acceptance checklist**

-   [ ] 28 days exported by default, oldest first, with dates in local
    time

-   [ ] Every run, bike and swim has laps; every swim lap has length
    arrays

-   [ ] Swim rests show as {\"rest_s\": ...}

-   [ ] HRV, sleep, resting HR, Body Battery, stress and readiness are
    present for every day that has them

-   [ ] Training status, acute load and ACWR per day, or listed in
    not_available

-   [ ] No secrets, tokens, email or GPS anywhere in the output (test
    with a text search for "token", "@", "lat" and "lon")

-   [ ] Output pastes into a chat without being cut off (under about 400
    KB), or downloads as .json
