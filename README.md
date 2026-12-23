# Weather-Aware Truck Routing

Helps a truck driver choose the safest route by weather, load weight and travel
time. Enter an origin, a destination, a departure and a load; the app compares
three truck routes, checks the forecast at every checkpoint **for the moment the
truck gets there**, and recommends one with its reasons.

**Live app:** <https://waseem-truck-routing.vercel.app> · **Walkthrough:** [a 6-minute video](https://www.loom.com/share/a60a45edc9fb475da8d406bb96a7031c)

![A trip from New Orleans to Atlanta: three routes draw themselves, the recommended one
appears on a road sign, and the truck drives through the forecast](docs/preview.webp)

_New Orleans to Atlanta with 45,000 lb on 23 December 2026. The fastest route drives into 25
miles of Severe rain, so the app recommends one that takes 17 minutes longer and has none._

- **Three truck routes** from TomTom, drawn with their risk along the way.
- **Weather at the truck's ETA** every 10, 25 or 50 miles, classified by the brief's wind,
  rain, snow and load rules.
- **A recommendation on a guide sign** that says why, e.g. _"vs Route A: 25 fewer Severe
  miles (0 vs 25)"_. The sign turns red when even the best route is not safe to drive.
- **A weather heatmap** along the corridor for the next 48 hours. Press play, or drag the
  slider: the storms move and the truck drives to where it will be at that hour. The slider
  itself shows the risk on the way and how much of the corridor is affected, hour by hour.
- **Made for a phone in a cab too.** The panel becomes a sheet that slides over the map.
  Everything works with the keyboard, and animations respect the reduced-motion setting.

![The trip on a phone: the map, the recommendation and the checkpoints](docs/phone.webp)

_The same trip leaving the afternoon before. Every route meets No Travel rain, so the sign is
red and the app suggests leaving later._

## How it works

```mermaid
flowchart LR
    form[Trip form] -- "POST /api/plan" --> api[Django API]
    api -- "&nbsp;truck routes + timing&nbsp;" --> tomtom[(TomTom)]
    api -- "&nbsp;hourly forecast,&nbsp;<br/>&nbsp;100 places per call&nbsp;" --> meteo[(Open-Meteo)]
    api --> rules["&nbsp;checkpoints,&nbsp;<br/>&nbsp;risk rules,&nbsp;<br/>ranking"]
    rules -- "&nbsp;routes, ETAs, risk, reasons&nbsp;" --> map[Map and panel]
    map -- "POST /api/heatmap" --> api
    map -. "&nbsp;only when the&nbsp;<br/>&nbsp;server has used up&nbsp;<br/>&nbsp;its free calls&nbsp;" .-> meteo
```

1. **Routes.** TomTom returns the fastest truck route and two alternatives for the
   vehicle's weight. If it offers fewer than three distinct ones, the API asks for the
   fastest route that keeps off the middle of those already found. A detour counts when it
   shares less than 80% of its corridor with another route and takes at most 1.5 times as
   long as the fastest.
2. **Checkpoints and ETAs.** A checkpoint every N miles, plus the destination. ETAs
   follow TomTom's own timing, given about every five miles, so city streets and
   interstates keep their own speeds instead of one trip-wide average.
3. **Weather and risk.** One batched forecast lookup covers every checkpoint of every
   route. Each checkpoint takes the worst of its wind, rain and snow levels. Open-Meteo counts
   its free calls [per IP address](https://github.com/open-meteo/open-meteo/discussions/853),
   and free hosting shares one with strangers. So when the server is refused, or gets no
   answer in time, it answers 503 with the exact requests it still needs; the browser makes
   them from its own address and sends the answers along with the trip. The rules still run
   in one place, on the server.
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
- **Very long trips:** with more than 400 checkpoints (over about 1,300 miles at the 10-mile
  setting) each one takes the weather of the nearest 25-mile point, which keeps a plan
  within the free forecast limit. The app says so.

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
429 for too many requests, 502 when a provider is down. A 503 with `weather_urls` asks the
client to fetch those forecasts and post the trip again with
`"weather_answers": [{"url": "…", "body": "…"}]`.

## Performance

- **Planning starts before the click.** Comparing truck routes takes TomTom 3 to 10 seconds,
  and 13 from coast to coast. The app asks as soon as the form is complete, so the answer is
  usually there when the button is pressed.
- **The slider never waits.** All 48 hours arrive in one answer, about 25 KB (gzip) for a
  typical trip. The browser blends points and hours itself. Which points a pixel mixes is
  worked out once, in a web worker; after that a frame takes 1 ms, or 4 ms coast to coast.
- **60 frames a second** on a laptop with integrated graphics while playing, dragging the
  slider, and switching routes or layers, even from Seattle to Miami with 1,054 checkpoints.
  With the processor slowed down four times to stand in for a cheap phone, playing still runs
  close to 60 and dragging at 30.
- **The map does not wait for its tiles.** The base map's style and a 13 KB outline of North
  America come with the app, so coasts, state borders and the trip appear at once and the
  detailed tiles fade in over them. Should the tile server be down, trips still work; the map
  is then without place names and roads of its own.
- **Nothing waits for the first plan.** Shaders are compiled while the page loads, and
  checkpoint rows out of sight are not laid out or painted.
- **Small start.** The form needs about 120 KB of JavaScript (gzip); the map code loads on
  demand.
- **Caching.** Routes are kept for 10 minutes and forecasts for an hour, so changing the
  sampling interval costs no routing call.
- **A lost request does not hold up the driver.** When TomTom takes longer than 8 seconds it
  is asked a second time, and the first answer counts. A stalled weather request is dropped
  after six seconds and asked once more, and then it is the browser's turn.

## Project layout

```
backend/                 Django 5.2 + Django REST Framework, no database
  planner/domain/        the rules: plain Python, no Django, no network
  planner/services/      TomTom and Open-Meteo clients, weather relay, planning, heatmap
  planner/api/           endpoints, validation, JSON
  planner/tests/         pytest, with offline fakes for both providers
frontend/                React 19 + TypeScript + Vite + Tailwind
  src/map/               MapLibre map, heatmap layer, time slider with the truck
  src/components/        trip form, road sign, route cards, checkpoint list
  src/hooks/             form state and other React hooks
  src/lib/               pure helpers with unit tests, and the heatmap's worker
  src/api/               typed client, queries, and the browser's side of the weather relay
vercel.json              deploys both to Vercel, on one address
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

`vercel.json` puts both parts on one [Vercel](https://vercel.com) address: the site as
static files, and Django behind `/api`. The free Hobby plan is enough and asks for no card.

```bash
npm install --global vercel
vercel link                                    # makes the project
vercel env add TOMTOM_API_KEY production       # asks for the key
vercel env add DJANGO_SECRET_KEY production    # any long random text
vercel deploy --prod
```

An idle server starts within a second or two. The site has that done while the form loads.

## Limits and next steps

- ETAs are driving time only. Hours-of-service breaks (30 minutes after 8 hours, 10 hours
  after 11) would shift the later checkpoints of long trips.
- When every route is closed the app suggests waiting; the hourly corridor data could also
  name the first safe departure.
- Weather between two checkpoints is not counted. Thunderstorms are small, so on stormy
  days the 10-mile setting is worth it. Forecast models themselves see 3–25 km cells.
- Open-Meteo's free plan is for non-commercial use and answers for 10,000 places a day per
  address; a trip with its heatmap takes about 210. A product would use its paid plan.
- Place search is free for 2,500 requests a month. After that the app falls back to
  TomTom's Geocoding API, which needs whole names.
- Not covered by the brief's rules, but relevant to trucks: ice, visibility, road closures
  and National Weather Service alerts.
- Caches live in the memory of one server. A second one, which Vercel starts under load,
  finds its routes and forecasts anew. Real traffic would justify a shared cache such as Redis.

Routing © TomTom · Weather by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) · Map ©
[OpenFreeMap](https://openfreemap.org/), OpenMapTiles, OpenStreetMap contributors
