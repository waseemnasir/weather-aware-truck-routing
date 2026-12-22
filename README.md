# Weather-Aware Truck Routing

Helps a truck driver choose the safest route by weather, load weight and travel
time. Enter an origin, a destination, a departure and a load; the app compares
three truck routes, checks the forecast at every checkpoint **for the moment the
truck gets there**, and recommends one with its reasons.

**Live app:** _link added with the deploy_ · **Walkthrough:** _link added with the video_

![Dallas to Nashville on 22 December 2026, nine hours after departure](docs/screenshot.jpg)

_Dallas to Nashville with 45,000 lb on 22 December 2026. The fastest route crosses 25 miles
of High risk, so the app recommends Route B: two and a half hours longer, with no High or
Severe miles and the lowest average risk._

- Three truck routes from TomTom, drawn with their risk along the way.
- Weather every 10, 25 or 50 miles at the truck's ETA, classified by the brief's
  wind, rain, snow and load rules.
- A recommendation that says why, e.g. _"vs Route A: 25 fewer High-risk miles (0 vs 25)"_.
- A weather heatmap along the corridor with a 0–48 hour slider that also shows
  where the truck will be at that hour.

## How it works

```mermaid
flowchart LR
    form[Trip form] -- "POST /api/plan" --> api[Django API]
    api -- "truck routes + timing" --> tomtom[(TomTom)]
    api -- "hourly forecast,<br/>100 places per call" --> meteo[(Open-Meteo)]
    api --> rules["domain/<br/>checkpoints · risk · ranking"]
    rules -- "routes, ETAs, risk, reasons" --> map[Map and panel]
    map -- "POST /api/heatmap" --> api
```

1. **Routes.** TomTom returns the fastest truck route and two alternatives for the
   vehicle's weight. If it offers fewer than three distinct ones, the API routes
   through points beside the trip and keeps detours that share less than 80% of
   their corridor with another route and take at most 1.5 times as long.
2. **Checkpoints and ETAs.** A checkpoint every N miles, plus the destination. ETAs
   follow TomTom's own timing, given about every five miles, so city streets and
   interstates keep their own speeds instead of one trip-wide average.
3. **Weather and risk.** One batched forecast lookup covers every checkpoint of every
   route. Each checkpoint takes the worst of its wind, rain and snow levels.
4. **Recommendation.** Each checkpoint speaks for the road halfway to its neighbours,
   so miles by risk level always add up to the route length. Routes are then ranked.
5. **Heatmap.** An even grid of up to 200 points over the corridor plus every checkpoint,
   hour by hour from departure to +48 h. The colour at a checkpoint is exactly the
   checkpoint's own, even when a storm is smaller than the grid; a test checks that the
   map and the checkpoints agree.

## Risk rules

| Condition    | Low    | Moderate   | High       | Severe    | No Travel |
| ------------ | ------ | ---------- | ---------- | --------- | --------- |
| Wind (mph)   | < 25   | 25–<35     | 35–<45     | 45–<55    | ≥ 55      |
| Rain (in/hr) | < 0.10 | 0.10–<0.25 | 0.25–<0.50 | 0.50–1.00 | > 1.00    |
| Snow (in/hr) | < 0.5  | 0.5–<1.0   | 1.0–<2.0   | 2.0–3.0   | > 3.0     |

Load rules: 45–54 mph with more than 30,000 lb is **No Travel**; 35–44 mph with more
than 40,000 lb is **Severe**.

Routes are ranked by fewest Severe miles, then fewest High miles, then lowest average
risk (0 = Low … 4 = No Travel, weighted by miles), then shortest travel time.

The rules live in [`risk.py`](backend/planner/domain/risk.py) and
[`recommend.py`](backend/planner/domain/recommend.py), with a test for every boundary.

### Decisions where the brief leaves room

- **Shared band edges** (0.25 in/hr is in two columns): the value belongs to the higher band.
- **No Travel in the ranking:** it comes before Severe, so a route the rules close never
  beats an open one. If every route is closed, the app says so and suggests waiting.
- **Wind** is the sustained speed. Gusts are shown but do not change the level.
- **Weather at the ETA:** wind is interpolated between hours; rain, snow and gusts are
  the forecast for the hour the truck passes through.
- **Readings are rounded** to 0.1 mph and 0.01 in before classifying, so the number on
  screen always matches its level.
- **Vehicle:** 35,000 lb empty truck plus the load, limited to 65 mph.
- **Departure** is entered in the origin's local time; each ETA is shown in the
  checkpoint's own time zone. Hour 0 of the slider is the departure.

## API

| Endpoint                                  | What it does                                                  |
| ----------------------------------------- | ------------------------------------------------------------- |
| `POST /api/plan`                          | Routes, checkpoints, risk, ranking and reasons                |
| `POST /api/heatmap`                       | Corridor risk for 0–48 h; same body, reuses the plan's routes |
| `GET /api/geocode?q=denv`                 | Place suggestions (US and Canada)                             |
| `GET /api/timezone?lat=39.74&lon=-104.99` | Time zone of the origin                                       |
| `GET /api/health`                         | Uptime check                                                  |

```json
{
  "origin": { "lat": 39.7392, "lon": -104.9903 },
  "destination": { "lat": 40.7608, "lon": -111.891 },
  "departure": "2026-12-22T08:00:00-07:00",
  "load_lb": 42000,
  "interval_miles": 25
}
```

Errors carry a readable `detail`: 400 for bad input, 422 when no truck route exists,
429 for too many requests, 502 when a provider is down.

## Performance

- **Planning starts before the click.** Comparing truck routes takes TomTom 1.5 seconds for
  500 miles and about 5 for 1,000. The app asks as soon as the form is complete, so the
  answer is usually there when the button is pressed.
- **The slider never waits.** All 48 hours arrive in one answer, about 25 KB (gzip) for a
  typical trip. The browser blends points and hours itself, about 3 ms per step.
- **The map updates in place.** Hovering, switching routes and moving the slider never
  re-render the page, and routes appear before the basemap has finished loading.
- **Small start.** The form needs about 110 KB (gzip); the map code loads on demand.
- **Caching.** Routes are kept for 10 minutes and forecasts for 30, so changing the
  sampling interval costs no routing call. A stalled weather request is dropped after six
  seconds and asked again.

## Project layout

```
backend/                 Django 5.2 + Django REST Framework, no database
  planner/domain/        the rules: plain Python, no Django, no network
  planner/services/      TomTom and Open-Meteo clients, planning, heatmap
  planner/api/           endpoints, validation, JSON
  planner/tests/         pytest, with offline fakes for both providers
frontend/                React 19 + TypeScript + Vite + Tailwind
  src/map/               MapLibre map, heatmap layer, forecast slider
  src/components/        form, results, checkpoint table
  src/lib/               pure helpers with unit tests
render.yaml              deploys both to Render
```

## Run it locally

You need Python 3.12, Node 20.19+ and a free
[TomTom API key](https://my.tomtom.com/keys). Open-Meteo and the basemap need no key.

```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env               # then add TOMTOM_API_KEY
python manage.py check_providers   # one live call to both providers
python manage.py runserver
```

```bash
cd frontend                        # in a second terminal
npm install
npm run dev                        # http://localhost:5173, /api goes to Django on :8000
```

Tests: `pytest` in `backend/`; `npm test` and `npm run lint` in `frontend/`. CI runs
both, plus type checks, builds and Django's deploy check.

## Deploy

`render.yaml` is a [Render Blueprint](https://render.com/docs/blueprint-spec) for the API
and the static site, both on free plans. In Render choose **New → Blueprint**, pick this
repository and paste the TomTom key when asked. If Render adds a suffix to a service name,
update the two `onrender.com` addresses in the file.

A free API service sleeps after 15 idle minutes and takes about a minute to wake. The
site pings it on load, and an uptime monitor calling `/api/health` keeps it awake.

## Limits and next steps

- ETAs are driving time only. Hours-of-service breaks (30 minutes after 8 hours, 10 hours
  after 11) would shift the later checkpoints of long trips.
- When every route is closed the app suggests waiting; the hourly corridor data could also
  name the first safe departure.
- Weather between two checkpoints is not counted. Thunderstorms are small, so on stormy
  days the 10-mile setting is worth it. Forecast models themselves see 3–25 km cells.
- Place search is free for 2,500 requests a month. After that the app falls back to
  TomTom's Geocoding API, which needs whole names.
- Not covered by the brief's rules, but relevant to trucks: ice, visibility, road closures
  and National Weather Service alerts.
- Caches live in one process. Running several would need a shared cache such as Redis.

Routing © TomTom · Weather by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) · Map ©
[OpenFreeMap](https://openfreemap.org/), OpenMapTiles, OpenStreetMap contributors
