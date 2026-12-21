# Weather-Aware Truck Routing

A React + Django app that helps a truck driver choose the safest route based on
weather, load weight and travel time.

> Work in progress. The live link, the walkthrough and the full write-up come
> with the first release.

## Backend (Django + DRF)

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env              # then add your TomTom API key
python manage.py check_providers  # one live call to TomTom and Open-Meteo
pytest
python manage.py runserver
```

## Frontend (React + TypeScript + Vite + MapLibre)

```bash
cd frontend
npm install
npm run dev    # http://localhost:5173; /api is proxied to the Django server on :8000
npm test       # unit tests (Vitest)
npm run lint
npm run build  # production build; set VITE_API_URL to the API's address first
```
