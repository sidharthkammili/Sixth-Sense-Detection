# React dashboard integration

The starting backend on `feature/react-migration` was `b1ef76ba558bc5bf4144762f398867e3ccc7dc44`. This branch merged `origin/coordinate-fix` at `d95b1d7dbed4efd2588b5748fdac52039830c6cb` in `c3c053a`.

## Endpoint inventory

Paths are relative to `/api`. Authenticated writes require the session cookie and `X-CSRF-Token`. The browser validates JSON and floor-plan bytes through `@ssd/contracts`.

| Method and path | Access | Input | Response and shared contract | Dashboard use |
| --- | --- | --- | --- | --- |
| GET `/session` | Optional session | None | `{user, csrf, setup_required, demo_enabled}` via `SessionResponseSchema` | Restore session, choose setup or sign-in |
| POST `/setup` | First user only | Name, email, password, building name via `SetupPostRequestSchema` | Cookie and `{user, csrf}` via `SetupPostResponseSchema` | First-time setup |
| POST `/login` | Public | Email, password via `LoginPostRequestSchema` | Cookie and `{user, csrf}` via `LoginPostResponseSchema` | Sign in |
| POST `/logout` | Session and CSRF | Empty object via `LogoutPostRequestSchema` | `{signed_out:true}` via `LogoutPostResponseSchema` | Sign out |
| GET `/buildings` | Session | None | `{buildings}` via `BuildingsResponseSchema` | Resolve exactly one assigned building |
| PATCH `/buildings/:id` | Owner or admin | Name, width, length via `BuildingPatchRequestSchema` | `{building}` via `BuildingPatchResponseSchema` | Building settings |
| GET `/rooms` | Building member | `building_id` | `{rooms}`, with sensor rows, via `RoomResponseSchema` | Building plan and configuration |
| POST `/rooms` | Owner or admin | Building ID, name, geometry, capacity, restriction via `RoomPostRequestSchema` | `{room}` via `RoomPostResponseSchema` | Add a room |
| PATCH `/rooms/:id` | Owner or admin | Editable room fields via `RoomPatchRequestSchema` | `{saved:true}` via `RoomPatchResponseSchema` | Save room geometry and restriction |
| GET `/clusters` | Building member | `building_id` | `{clusters}` with active sensors via `ClusterGetResponseSchema` | Cluster list, pose and coverage |
| POST `/clusters` | Owner or admin | Identifier, room ID and sensor poses via `ClusterPostRequestSchema` | Cluster and one-time credential via `ClusterPostResponseSchema` | Register a cluster and initial sensors |
| PATCH `/clusters/:id` | Owner or admin in current and destination buildings | Room ID, optional complete roster with `cluster_id` on each sensor via `ClusterPatchRequestSchema` | Updated cluster via `ClusterPatchResponseSchema` | Save shared pose, change roster, or move the cluster |
| PATCH `/sensors/:id` | Owner or admin in current and destination buildings | Single-sensor changes via `SensorsPatchRequestSchema` | `{sensor}` via `SensorsPatchResponseSchema` | Shared pose and roster use the cluster transaction |
| GET `/dashboard/heatmap` | Building member | Building ID, source, start and end via `BuildingHeatmapQuerySchema` | Building dimensions and person-seconds per cell via `BuildingHeatmapResponseSchema` | Overview and Heatmap |
| GET `/dashboard/history/:id` | Building member | Room ID and source, optional start, end and limit via `RoomHistoryQuerySchema` | Captured times, headcounts and forecast via `RoomHistoryResponseSchema` | Overview and Forecast |
| GET `/dashboard/alerts` | Building member | Building ID, optional source and limit via `BuildingAlertsQuerySchema` | Alert list via `BuildingAlertsResponseSchema` | Overview and Alerts |
| PATCH `/alerts/:id` | Building member | Empty object via `AlertsPatchRequestSchema` | `{acknowledged:true}` via `AlertsPatchResponseSchema` | Acknowledge an alert |
| GET `/floor-plan` | Owner or admin | Building ID via `FloorPlanQuerySchema` | PNG or JPEG bytes via `FloorPlanResponseSchema` | Display a floor-plan reference |
| POST `/floor-plan` | Owner or admin | Building ID, base64 bytes and image MIME via `FloorPlanUploadSchema` | `{uploaded:true}` via `FloorPlanUploadResponseSchema` | Upload a reference image, up to 5 MB |
| GET `/health` | Public | None | `{status:"ok"}` | Process health check |
| POST `/telemetry` | Cluster identifier in `X-Cluster-Key` | Raw readings, validated by the device route | `{accepted:true}` | Device integration endpoint |
| POST `/sensors`, POST `/demo/step` | Session and CSRF | Deprecated or unfinished | HTTP 501 | Sensor configuration uses clusters. Seeded demo readings are viewable. |

The rooms and clusters queries reuse the shared building-ID query shape. The browser keeps the CSRF token and one-time cluster credential in memory.

## Coordinates and monitoring

- A building is centered at `(0, 0)`. Room x/y values are center offsets in meters. Width is the x extent, length is the y extent, and height is floor-to-ceiling. The room API has no z field. The map projects +x to the right and +y up.
- Clusters write building-relative x/y offsets and mounting z in meters, plus `pitch` and `rotation` (yaw) in degrees in [0, 360). The preview follows the documented clockwise-from-up yaw. One transactional request applies the same pose to every included sensor. An omitted roster preserves it. An empty roster disables every active sensor and has no stored pose. Reselecting a disabled type restores its ID.
- The PDF's sensor table provides C4001 2.4 m / 180°, MLX90640 3.5 m / 99°, and HuskyLens 9 m / 60°. Illustrative top-down sectors use the cluster's x/y/yaw. Height and pitch are displayed numerically. Calibrated coverage needs mounting, vertical orientation, wall and obstruction information.
- The Overview displays accumulated person-seconds over the last 24 hours and recent headcounts for the selected room. Room history provides captured times and counts. The UI distinguishes a reported zero from a missing count and marks stale readings. Forecasts display the backend's UTC hourly estimates and 95% intervals where available. Alerts are generated and acknowledged by the backend.

## Backend limits and compatibility

- Dashboard requests require one source. The controls select `physical`, `isaacsim`, or `demo` until the API can provide unified monitoring.
- Restricted-room alerts fire on the first occupied reading, an empty-to-occupied transition, or an explicit entry event. Repeated occupied readings do not each create an alert.
- Device ingress stores raw telemetry. Normalization into occupancy readings, physical and simulator parity, and replacing identifier-based authentication with the generated credential remain backend integration work.
- Room writes validate positive geometry and fit in the centered building. Overlap detection and cluster mounting bounds remain pending. Uploaded floor-plan images are references. Decoded detection positions have no published coordinate semantics.
- The coordinate branch changes database geometry columns and meanings. Earlier databases need a dedicated migration with an agreed conversion. Use a separate `SSD_DATA_DIR` for local evaluation.
- Focused integration fixes restore building writes, demo setup, centered room fit checks and standalone sensor bounds comparisons. Updated regression fixtures use the active coordinate and roster contracts.
