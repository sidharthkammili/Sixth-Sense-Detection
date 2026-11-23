# Sixth Sense Detection

A local dashboard for occupancy monitoring, room activity, hourly headcount forecasts, restricted-room alerts, and building and sensor-cluster configuration.

## Run locally

Install Node.js 24 or later. From the repository root, run:

```sh
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:8080** and create the first workspace. The server stores data locally in SQLite and serves the compiled React dashboard and API from the same origin.

If this checkout already has a database from before `coordinate-fix`, copy `.env.example` to `.env` and set `SSD_DATA_DIR` to a separate path such as `./data/frontend-local` before starting. Demo seeding is enabled by default for first-time setup. Choose **Demo readings** to view sample observations and forecasts, or set `SSD_DEMO_ENABLED=false` before setup for an empty workspace.

## Update an existing database for room and cluster deletion

New databases get the delete rules automatically. For an existing database, stop the app and any other writers, locate `sixth-sense.sqlite` in the configured data directory, and create a verified backup at a separate, unused path. Use SQLite's backup command so the backup includes committed data in the write-ahead log.

```sh
sqlite3 "path/to/sixth-sense.sqlite" ".backup 'path/to/sixth-sense.before-delete-cascades.sqlite'"
sqlite3 "path/to/sixth-sense.before-delete-cascades.sqlite" "PRAGMA integrity_check;"
python backend/migrations/02-repair-delete-cascades.py "path/to/sixth-sense.sqlite"
```

Confirm the backup check prints `ok` before migrating. Use `python3` if that is your Python 3 command. Run this migration directly, including for databases that already ran `01-delete-cascade.sql`. It leaves correct foreign keys in place, checks referential integrity before committing, and can be rerun safely. Keep the backup and restart the app after a successful run.

## Develop

In the first terminal, build the shared contracts and backend, then start the API.

```sh
npm run build:backend
npm start
```

In the second terminal, start Vite.

```sh
npm run dev
```

Open **http://127.0.0.1:5173**. Vite proxies `/api` to `http://127.0.0.1:8080` and preserves the incoming host so it matches the browser origin. To use another address, set `SSD_API_TARGET` in the Vite process environment.

Run `npm run build:frontend` after building the contracts to rebuild production assets. The root `npm run build` builds the contracts, backend, and frontend in order.

## Verify

```sh
npm run typecheck
npm run check
npm test
npm run test:browser
```

The browser checks start servers with temporary SQLite databases and use an installed Chrome browser. Set `SSD_CHROME_EXECUTABLE` to point to a Chromium executable if needed.
The backend suite also tests the SQLite migration on temporary databases when Python 3 is available on `PATH`.

See [the frontend API inventory and backend limits](docs/FRONTEND.md). Keep local configuration, credentials, and client data out of Git.
