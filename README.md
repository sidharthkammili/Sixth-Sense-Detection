# Sixth Sense Detection

Texas A&M University · CSCE 483 Capstone · Team Big Bros

Sixth Sense Detection estimates room occupancy using a physical ESP32-S3 cluster or a virtual cluster in NVIDIA Isaac Sim. An Express server collects telemetry in SQLite. A Python adapter combines the sensor readings, and the React dashboard displays counts, positions, heatmaps, alerts, and forecasts.

## Project packages

| Archive | Use |
| --- | --- |
| `Software_For_ESP32_and_Dashboard.zip` | ESP32 firmware and dashboard software. Start here for a physical or simulated run. |
| `SixthSense_TwoRooms_Lite.zip` | Lightweight reference scene for Isaac Sim. |
| `SixthSense_TwoRooms.zip` and `SixthSense_Realistic_TwoRooms.zip` | Alternate two-room scene packages. |
| `SixthSense_Indoor_Props.zip` | Indoor assets for scene editing. |
| `SensorEnclosureDrawings.zip` | Enclosure drawings for the physical sensor cluster. |

The setup commands follow the software layout documented in the final report.

## Start the dashboard

1. Install Node.js 24+ and Python 3.10+. Extract the software ZIP and open a terminal in the folder containing `package.json`, `.env.example`, and `adapter/`. The commands below use Windows PowerShell. On macOS or Linux, use `npm` and run Python commands with `.venv/bin/python` after creating the virtual environment.

```powershell
npm.cmd ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r adapter/requirements.txt
```

2. Edit `.env`. Replace the example absolute path with your own. The adapter commands below assume the database will be in `data/handoff` under the software root.

```dotenv
SSD_HOST=127.0.0.1
SSD_PORT=8080
SSD_SERVER_URL=http://127.0.0.1:8080
SSD_DATA_DIR=C:/path/to/Sixth-Sense-Detection/data/handoff
SSD_DEMO_ENABLED=false
```

For a demo without hardware or Isaac Sim, set `SSD_DEMO_ENABLED=true` before creating the workspace. For a cluster or simulator on another computer, bind `SSD_HOST` to the server's LAN address or `0.0.0.0`, set `SSD_SERVER_URL` to its reachable LAN URL, and allow the configured port on the trusted local network.

3. Build and run the server from the software root. Keep the terminal open.

```powershell
npm.cmd run build
npm.cmd start
```

4. Open `http://127.0.0.1:8080/api/health` and look for `{"status":"ok"}`. Open `http://127.0.0.1:8080` and create the owner account. For live operation, add your building, room, and cluster. For a seeded demo, choose **Demo** in **Overview**. For LAN use, substitute the server's LAN address.

## Start live sensor fusion

Open a second terminal at the software root after the server has created its database. Set the actual database path, checkpoint, and server URL for your setup.

```powershell
$env:DB_PATH = (Resolve-Path .\data\handoff\sixth-sense.sqlite).Path
$env:API_BASE_URL = 'http://127.0.0.1:8080'
$env:WEIGHTS_PATH = (Resolve-Path .\adapter\best_fusion_weights.pth).Path
.\.venv\Scripts\python.exe adapter/adapter.py
```

Confirm the adapter loaded the trained checkpoint, then send fresh telemetry. Physical and virtual clusters send data to `POST /api/telemetry`. The adapter reads the queue and submits fused readings to `POST /api/ml/fused`.

## Connect the physical cluster

Use the ESP32-S3-DevKitC-1-N8R8 and the integrated Arduino sketch. Disconnect power while wiring and check the sketch's pin declarations. Share ground across all sensors.

| Sensor | Power | ESP32-S3 signals |
| --- | --- | --- |
| HuskyLens K210 | 5 V | Sensor TX to GPIO20 and sensor RX to GPIO19 over UART |
| MLX90640 | 3.3 V | SDA to GPIO6 and SCL to GPIO7 |
| C4001 mmWave | 3.3 V | SDA to GPIO42 and SCL to GPIO41 |

1. In Arduino IDE, select the matching ESP32-S3 board and serial port. Install the libraries listed in the sketch. Set the Wi-Fi credentials, server LAN URL, and a unique cluster identifier. Use HuskyLens **Object Recognition** over UART and C4001 over I²C.
2. In **Sensor clusters**, register the same identifier, assign the room, enable the installed sensors, and enter the measured pose. Use building-centered meters with +X right, +Y front, and +Z up. Yaw runs clockwise from +Y. Restart the adapter after editing a loaded pose.
3. Upload the sketch and confirm connection and successful telemetry in Serial Monitor. In **Overview**, select **Physical sensors**. Compare a clear zone and a one-person walk-test against **Headcount** and **Captured**.

## Run an Isaac Sim scene

1. Install Isaac Sim. The final report documents version 6.1.0. Match the stage's version if you recover one built with a different release.
2. Extract one scene archive, keep its asset paths together, and open the `.usd` or `.usda` stage. Use the same room dimensions, coordinate origin, and cluster poses in the dashboard.
3. For live dashboard integration, use the recovered project bridge or implement one against the software's telemetry schema. The virtual sensor inputs include a 24 × 32 thermal grid in °C, person bounding boxes, and radar presence and range. Register a distinct virtual cluster identifier and send a test packet to `POST /api/telemetry`.
4. Check the reading in **Overview** with **Isaac Sim** selected. Try an empty room, a known actor position, and a room transition. If a reading appears under **Physical sensors**, check how the adapter and server assign the source.

The scene packages are starting points. Reproducing the original training run requires the matching bridge scripts and JSONL episodes. The documented training entry point is `adapter/Train.py`.

## Troubleshooting and handoff

- **Dashboard unavailable.** Check the server process, `/api/health`, bind address, and port. Rebuild from the software root if the older interface appears.
- **Cluster online, readings stale.** Match the registered identifier and source. Check the adapter's database path and checkpoint. Generate packets after the adapter starts.
- **Positions shifted or mirrored.** Verify the origin, sensor pose, and yaw. Restart the adapter and repeat the known-position test.
- **Before handing off.** Save the software revision, firmware configuration with credential placeholders, room and sensor poses, matching checkpoint, and a sample packet with its expected reading. Run `npm.cmd test` in a test workspace.

The physical prototype was tested with one cluster and up to three people. Counts and positions are estimates. Check capture timestamps and follow site procedures to verify alerts. Keep the prototype on a trusted local network.


================ OLD ================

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
