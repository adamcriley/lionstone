# Lionstone

Lifting tracker for the Lionstone gym iPad. Live at
**https://adamcriley.github.io/lionstone/**.

- Built for an original iPad Air on iOS 12 (Safari 12): plain HTML, CSS and ES2017 JavaScript, no build step.
- Reads routines and recent workouts from the private `training-logs` repo and saves each
  finished workout there as `lifting/YYYY-MM-DD.json`.
- **Train** opens on a week preview (Mon-Sun, arrows for last and next week). Tap a day: lift days
  start today's routine; run days show the suggested distance with outside pace (min/mi) and
  treadmill speed (mph at 1%) side by side, the time, the workout and why it changed. Done days
  show what was logged. Suggestions come from `summary/suggestions.json`; every routine is still
  listed below to start any of them today. Today also has a **body check**: "All good", or pick
  any areas bothering you and rate each 1-10. Today's plan shows what that means right away (walk
  or rest instead of running at 4+), and it uploads to `checkins/<date>.json` (queued offline).
- **Progress** mode (tab in the header, or open `/#progress`; phones open it by default) reads
  `summary/lifts.csv` and `summary/runs.csv`: training calendar, weekly miles and lifting volume,
  coming up (the next 7 days of suggested runs: distance, pace, treadmill mph, reasons, from
  `summary/suggestions.json`), training load & readiness (weekly load, fitness / fatigue / form, from `summary/model_daily.csv` and
  `summary/model_fit.json`), race forecasts (half and marathon, with ranges and their history, from
  `summary/forecast.csv`), body & fuel (trend weight, calories, estimated maintenance, protein, from
  `summary/body_daily.csv`, now with waist), recovery (resting HR, HRV and sleep from the watch, and
  body checks, from `summary/wellness_daily.csv` and `summary/checkins.csv`), running trends (pace, HR, distance, cadence; runs vs walks at 15:00/mi; outdoor vs treadmill), kayaking
  (full section in season, one-line summary otherwise), main lifts, exercise trends and activity history.
- Works offline: the app is cached, the workout in progress is saved on every tap, and finished
  workouts wait in a queue until GitHub is reachable.
- The GitHub token is entered on the iPad and kept only in its local storage. This repo holds no
  data and no secrets.

## Files

```
index.html   page shell, home-screen icon tags
app.js       Train mode: screens, rest timer, GitHub sync, offline queue
progress.js  Progress mode: stats, main lifts, exercise trends, weekly volume, history (plain SVG charts)
style.css    dark and gold theme sized for a 9.7" iPad
sw.js        service worker that caches the app for offline use
img/         badge logo and icons
```

## Changing the routines

Routines live in `training-logs/app/routines.json` (built by `scripts/build_routines.py` there),
not in this repo. Change them there and tap **Sync now** on the iPad.

## Shipping a change

Bump the `?v=` numbers in `index.html` and `CACHE` in `sw.js` so the iPad picks up the new files.
