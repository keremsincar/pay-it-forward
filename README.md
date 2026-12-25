# Pay It Forward

A web app for the old "askıda yemek" tradition: someone pays for a meal in advance, and a student who needs it collects it later without having to ask anyone.

CS412 Web Application Development, Fall 2026, final project.

## The problem

Some students skip meals because of money, and asking for help is uncomfortable. People who want to help often don't know who needs it or whether a donation arrives. Pay It Forward connects both sides through local restaurants in Ilidža, Sarajevo.

## How it works

1. A **restaurant** adds its venue and sets a normal and a student price for each meal.
2. An **admin** approves the venue. Until then its meals stay hidden.
3. A **donor** tops up a demo wallet and gifts one or more meals.
4. A **student** claims a gifted meal, or buys one at the student price, and gets a QR code.
5. The restaurant scans the QR code or types the short code, then confirms delivery.

Rules that keep it fair:

- A student can hold one donated meal at a time and collect one every 24 hours.
- A claim expires after two hours. A donated meal returns to the pool, and a purchased meal is refunded.
- The donor sees whether each gift is available, reserved or delivered, but never who received it.

All payments are simulated. The app never sends or stores a full card number or CVV.

## Technology

| Part | Used for |
| --- | --- |
| React 18 | Components and state |
| React Router 7 | Pages, browser back button, shareable meal pass links |
| Tailwind CSS 4 | Styling, with design tokens in `frontend/src/style.css` |
| Vite 6 | Development server and build |
| MapLibre GL JS, OpenFreeMap | 3D restaurant map, no API key needed |
| jsQR | Reading QR codes from the camera or an image |
| Flask 3, Flask-Login | JSON API, cookie sessions, role checks |
| SQLite, SQLAlchemy | Data and transactions |

## Run it

You need Python 3.11 or newer and Node.js 22 or newer. Open two terminals in the project folder.

Terminal 1, the API:

```bash
python3 -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
flask --app app seed-demo       # demo accounts, a restaurant and three gifted meals
python app.py
```

Terminal 2, the React app:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

If port 5000 is taken (on a Mac, AirPlay Receiver often uses it), start the API with `PORT=5001 python app.py` and the React app with `ASKIDA_API_TARGET=http://127.0.0.1:5001 npm run dev`.

### Demo accounts

Every account uses the password `demo1234`. They are for local use only.

| Role | Email |
| --- | --- |
| Admin | admin@demo.ba |
| Restaurant | restaurant@demo.ba |
| Donor | donor@demo.ba |
| Student | student@demo.edu.ba |
| Second student | student2@demo.edu.ba |

To start again, stop the API, delete `instance/askida.db` and run `seed-demo` once more. To create your own admin instead, run `flask --app app create-admin`.

### Scan with a phone

Run `npm run dev -- --host`, then create the QR code. It uses the computer's network address, so a phone on the same Wi-Fi can open the meal pass. Live camera scanning inside the app needs HTTPS or localhost; on a phone over plain HTTP the Scan QR button opens the phone's camera to take a photo instead.

## Map and meal photos

The map tiles come from [OpenFreeMap](https://openfreemap.org/), with data from [OpenMapTiles](https://openmaptiles.org/) and [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Drag the compass button to rotate or tilt the map. 3D buildings appear from zoom level 14. The map needs WebGL and an internet connection; the restaurant list works without them.

The six photos in `frontend/public/meals/` were generated with AI (ImageGen) for this demo, so they don't show real dishes from a restaurant. Restaurant owners choose from these photos; the app has no file upload.

A database from an earlier version still works. When the API starts, it adds the missing meal description and photo columns and leaves existing data unchanged.

## Tests

```bash
python -m unittest discover tests     # API rules, from the project folder
cd frontend && npm test               # React and helper tests
npm run lint
```

## Project structure

```
app.py        Flask app setup, JSON check, error format
auth.py       Registration, sign in, roles, venue approval
offers.py     Venues, menus, offers, map data
claims.py     Gifts, claims, QR codes, delivery, expiry
wallet.py     Demo cards, top ups, balance changes
models.py     Database tables and write_transaction
seed.py       Demo data command
tests/        API tests
frontend/src/ React components, one file per page or panel
```

Some stored values are Turkish: `ogrenci` is student, `mekan` is venue, `bagisci` is donor, `askida` is available, `ayrildi` is reserved, `bekliyor` is waiting for pickup, `teslim` and `kullanildi` are delivered.

## Known limits

- Students are recognised by an address ending in `.edu.ba`, but the app doesn't send a confirmation email.
- Failed sign in attempts are counted in memory, so the count resets when the API restarts.
- The API runs on Flask's development server. It hasn't been set up for public hosting.
