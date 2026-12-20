# Life Dashboard for Android

A phone app with its own phone layout and three tabs at the bottom:

- **Home**, your day, calendar first: last night's sleep score, today's readiness and body
  battery, a one-week strip (Mon–Sun) with small blocks for each day's events and workouts
  (solid = done, dashed = planned; tap a day to see it, arrows for other weeks), the
  day at a glance (training planned and done next to the day's meals and macros), that day's
  schedule synced with Google Calendar, with meals in it (a "now" line and workouts ticked off;
  tap an item for its details; **List** or **Blocks** to see the day to scale with its free
  slots), your
  latest workout, and the weekly goals checklist.
- **Fitness**, with sub-headings you swipe along the top: **Readiness**, **Sleep**,
  **Training** (calendar, upcoming, key sessions), **Running**, **Cycling**, **Swimming** and
  **Trends**.
- **Meals**, your meal plan, read from your Google Calendar: any event with Breakfast, Lunch,
  Snack or Dinner in its title is a meal (e.g. *Lunch: chicken & rice*), with macros from a
  line in its notes (`kcal 550 · P 40 · C 60 · F 15`, `Protein: 40` lines, or `40g protein`).
  The tab shows which days have which meals, each day's meals with macros and totals, and the
  week's daily averages; Home shows the day's meals too. Meals stay out of the week strip. A
  calendar used only for meals can be added as `meals: https://…` so every event in it counts.
- **Home-screen widget, "Day timeline":** today as blocks, like Home's Blocks view: the work
  band, events, meals and workouts, free slots, a "now" line, plus the date, readiness and free
  time left. Long-press your home screen → **Widgets** → **Life Dashboard** → drag *Day timeline*
  out (4×4, resizable). It shows what the app last loaded, so it's refreshed each time you open
  the app; it redraws every 30 minutes to move the "now" line. Tap it to open the app.
- **Export for coach** (the **Coach** button at the top): the last 14 / 28 / 56 days as JSON to paste into a chat with an
  AI coach (spec: `docs/coach-export.md`), the same as the desktop version's button. The phone
  fetches the full details from Garmin when you tap **Build export** (about a minute), then
  **Copy for chat**. Read-only.
- **Garmin workouts** (Fitness → Training): structured workouts the AI coach writes into its
  calendar (between `[garmin]` and `[/garmin]` in an event's notes) are listed with a preview.
  **Send**, **Update on Garmin** or **Delete from Garmin** puts them in Garmin Connect, and from
  there on the watch; nothing is sent until you press a button. Mark the coach's calendar by
  starting its line in **⋯ → Google Calendar** with `coach:`. See `docs/garmin-workouts.md`.

It signs in to Garmin itself, so it needs no computer, server or GitHub sync. It keeps the
**last 12 months** of activities and the last 3 months of sleep and health data on the phone.
Your daily routine and weekly goals come from `backend/routine.json` and `backend/goals.json`,
built into the app: change them there and the next APK picks them up. Appearance (System, Light or
Dark), Sync now, Google Calendar and Sign out are under the **⋯** sync button at the top right. Tap a point or bar in a
chart to see its details. (The desktop version is unchanged.)

## Install

1. On your phone, open **https://github.com/henryjordaan8-arch/lifedashboard/releases/tag/android**.
2. Tap **LifeDashboard.apk** to download it, then open it.
3. Android asks to allow installs from your browser: tap **Settings**, turn on **Allow from this
   source**, go back and tap **Install**. Google Play Protect may warn about an unknown app; tap
   **More details → Install anyway**. The warning appears because the app isn't from the Play
   Store.
4. Open **Life Dashboard**, then sign in with your Garmin Connect email and password. If you use
   two-factor sign-in, enter the code Garmin sends you.

The first sync downloads a year of activities plus 3 months of sleep, HRV and daily stats,
which takes a few minutes. The dashboard fills in when it's done. After that, the app syncs
whenever you open it if the data is over an hour old, or when you tap **Sync now**.

**Calendar (optional):** tap **Calendar** at the top and paste your Google Calendar's
*Secret address in iCal format*, one per line. The steps are on that screen. This adds planned
sessions to the training calendar and key sessions and calls to Upcoming. To put a whole
calendar in one category, start its line with the category, for example `study: https://…`.

## Updates

**Most updates install themselves.** Each published build also uploads the app's screens as an
over-the-air update (`web.zip` and `web-latest.json` on the same release page). When you open the
app it checks for a newer one, downloads it in the background (its SHA-256 is checked), and a bar
says **Update ready · Restart now**; otherwise it switches over the next time the app starts. If a
new version fails to start, the previous one comes back by itself. You can also check from
**⋯ → Check for updates**. The footer shows the version and build number.

**Some updates need the APK** (changes to the widget or other native parts, marked by
`NATIVE_LEVEL` in `MainActivity.java`). Then the bar says **New version needs an app install**:
download the APK from the same page and install it over the old one. Your login and data are kept.
Each build checks that it's signed with the same key as the last one, and won't publish if it isn't.

A commit whose message contains `[no publish]` builds without releasing anything; run the workflow
by hand (GitHub → **Actions** → *Android app* → **Run workflow**) to release it.

- **"App not installed" or "conflicts with an existing package":** the new build was signed
  with a different key. That happens when no build ran for more than 7 days, because GitHub
  then clears the saved key. Uninstall the old app, install the new one and sign in again.
- **To avoid that:** make your own key once and add it as a repository secret called
  `ANDROID_SIGNING_KEY` (GitHub → Settings → Secrets and variables → Actions). This needs Java
  installed. Run the following, then paste the contents of `key.txt` as the secret value:
  ```bash
  keytool -genkeypair -keystore key.jks -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Life Dashboard"
  base64 -w0 key.jks > key.txt     # macOS: base64 -i key.jks -o key.txt
  ```
  You'll need to reinstall once after adding it.

## Privacy

- Your Garmin password goes only to Garmin and is never stored. The app keeps Garmin's login
  token and your activities in its own storage on the phone.
- Your calendar addresses are also kept only on the phone.
- **Sign out** deletes your Garmin login and data. The calendar addresses stay until you remove
  them under **Calendar**.
- The APK on the release page contains no data or login. It's the same app for anyone who
  downloads it.

## Things to know

- This uses Garmin's *unofficial* sign-in, like the desktop version. If Garmin changes it,
  sign-in can stop working until the app is updated.
- If you see *"Garmin is limiting sign-ins"*, wait 15–30 minutes or switch between Wi-Fi and
  mobile data.
- Personal bests are taken from the 12 months on the phone, not your whole history. For the 1Y
  range, there's no previous year to compare against.
- The readiness score uses the same formula as the desktop version, computed on the phone.
  Custom keyword settings from `backend/.env` (such as `KEY_SESSION_KEYWORDS`) don't apply on
  the phone, but ★ in a title still marks a key session.

## Build it yourself

You need Node.js 22+, Java 21 and the Android SDK (Android Studio installs it).

```bash
cd frontend
npm ci
npm run build:app
npx cap add android   # first time only
npx cap sync android
cd android && ./gradlew assembleDebug   # → app/build/outputs/apk/debug/app-debug.apk
```

The app's code is in `frontend/src/mobile/`:

- `garmin.ts` handles sign-in and API calls.
- `data.ts` syncs and stores the data on the phone.
- `local.ts` answers the dashboard's `/api/...` requests in place of the backend.
- `sport.ts`, `normalize.ts`, `readiness.ts` and `calendar.ts` mirror `backend/app/sport.py`,
  `normalize.py`, `readiness.py` + `scoring.py` and `calendar_feed.py`. Change both sides
  together.
