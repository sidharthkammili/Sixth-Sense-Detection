# Sixth Sense Detection

An MVP web dashboard for the Sixth Sense Detection room-monitoring capstone. It brings together room activity heatmaps, occupancy forecasts, current occupancy and confidence, and restricted-room alerts.

The prototype runs on one computer and stores client accounts, floor plans, rooms, sensor markers, readings, and alerts locally. It includes synthetic data so the team can develop and demonstrate the dashboard before connecting physical sensors or NVIDIA Isaac Sim.

## Start the MVP

Install **Node.js 24 or later**, clone the repository, and start the server:

```bash
git clone https://github.com/sidharthkammili/Sixth-Sense-Detection.git
cd Sixth-Sense-Detection
npm start
```

Open **http://127.0.0.1:8080** and create your first client account. Choose your own password of at least 12 characters. There are no default passwords or external package dependencies, so `npm install` is not required.

The first workspace includes six editable sample rooms and 15 days of synthetic readings. Click **Advance demo** on Overview to generate another sample snapshot; the second advance simulates occupancy in a restricted room. Select **Physical sensors** or **Isaac Sim** to view those feeds separately. Without incoming readings, these views show unknown occupancy.

For optional settings, copy `.env.example` to `.env`. To start with an empty workspace, set `SSD_DEMO_ENABLED=false` **before creating the account**. Runtime data lives in `data/`, which is excluded from Git. Restarting the application preserves saved state.

## Included

| Capability | Current behavior |
|---|---|
| Room activity heatmap | Colors rooms by occupied duration divided by observed duration over the last 24 hours; separately counts explicit entry events. |
| Occupancy prediction | Computes next-day hourly headcount with linear regression, approximate 95% prediction intervals, and chronological holdout error. |
| Current occupancy | Shows presence, optional headcount, upstream confidence, and upstream count bounds. Uncalibrated values are labeled. |
| Restricted-room alerts | Saves an alert on an empty-to-occupied transition or explicit entry event; supports acknowledgement and reentry. |
| Client login | Password hashing, expiring server sessions, CSRF protection, and backend ownership checks. |
| Floor-plan editor | PNG/JPG upload, draggable/resizable rooms, room names and capacities, restriction settings, sensor markers, and keyboard-editable position fields. |
| Accountability view | Shows computed forecast metrics, design targets, and the measurements still awaiting ground truth. |

Each client has an isolated workspace. To create another client locally:

```bash
npm run create-client -- client@example.com "Client name" "Building name"
```

The command prompts for a password without displaying it. This skeleton provisions one building per client. Team invitations, password reset, multiple buildings per client, and administrator roles can be added later.

## Connect the monitoring pipeline

1. Add a room and sensor marker in **Floor plan**. The details panel displays their IDs.
2. Generate a client ingestion key locally:

   ```bash
   npm run sensor-key -- client@example.com
   ```

   This authenticates with the account password and replaces any previous key. Store the new key in the adapter's local environment, never in browser JavaScript or Git.

3. Send normalized room estimates to `POST /api/telemetry` with the `X-Sensor-Key` header. Physical and simulated adapters use the same contract, with different `source` values.
4. Switch the dashboard to the corresponding feed. Current readings refresh every five seconds.

For a manual integration test, set `SSD_SENSOR_KEY` in the local `.env`, then run:

```bash
npm run simulate -- --room ROOM_ID --sensor SENSOR_ID --count 1 --entry
```

This sends a **test event** labeled `isaac_sim`; it does not connect to or run NVIDIA Isaac Sim. Replace this helper with the simulation team's real adapter. The dashboard accepts processed room estimates; sensor fusion and raw thermal/camera processing belong upstream and are not implemented here.

See [API contract](docs/API.md), [architecture](docs/ARCHITECTURE.md), and [validation plan](docs/VALIDATION.md).

## Project structure

| Path | Responsibility |
|---|---|
| `public/` | Responsive browser UI, charts, room editor, and login screens. |
| `server/index.mjs` | Local HTTP server, authenticated API, uploads, telemetry, and client authorization. |
| `server/store.mjs` | SQLite schema, password hashing, persistence, and alert transitions. |
| `server/prediction.mjs` | Hourly ordinary least squares and chronological evaluation. |
| `scripts/` | Account provisioning, sensor-key rotation, telemetry test helper, and syntax checks. |
| `tests/` | Backend integration and regression tests. |
| `.github/workflows/checks.yml` | GitHub Actions syntax and test checks. |

## Check the code

```bash
npm run check
npm test
```

No build step is needed: the server serves the HTML, CSS, and native JavaScript modules directly. Change frontend files and reload the browser; use `npm run dev` to restart the backend automatically after server changes.

## Prototype boundaries

- Synthetic data is not evidence of physical sensor accuracy. Demo confidence and current count ranges are deliberately illustrative; the forecast is actually calculated from synthetic history.
- A room-level heatmap works with presence data. Detailed spatial hotspots require calibrated occupant positions and are a later extension.
- The forecast predicts **headcount**, not a calibrated probability that a room will reach capacity. All hourly model labels use **UTC** in this skeleton.
- Current confidence and count intervals must come from the upstream model. Missing values remain unavailable; they are not invented by the dashboard.
- Isaac Sim scene reconstruction, automatic floor-plan recognition, device discovery, and raw sensor fusion remain integration work.
- SQLite is a small-prototype choice. The proposal's PostgreSQL target can replace the store behind the API during integration.
- The server defaults to loopback HTTP for local development. External client deployment needs an HTTPS reverse proxy, secure-cookie configuration, operational authentication review, and a networking plan consistent with the proposal's local-processing requirement.
- Floor plans are manually aligned to normalized coordinates. Uploading a 2D image does not create an Isaac Sim scene.

## Team collaboration

This private repository belongs to the personal GitHub account **`sidharthkammili`**. Use personal GitHub accounts for team collaboration so access is independent of a university organization. The owner can add groupmates as repository collaborators; GitHub access is separate from client accounts in the running dashboard.

Create a branch for your changes, run the checks, and open a pull request for the team to review. Do not commit `.env`, ingestion keys, account passwords, real client floor plans, or the runtime `data/` directory.

`package.json` has `private: true` to prevent accidental npm publication; GitHub repository visibility is configured separately.
