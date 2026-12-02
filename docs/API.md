# Monitoring API contract · v0.1

The browser and API share an origin. Browser authentication uses an HttpOnly session cookie, and every authenticated mutation requires the session's `X-CSRF-Token`. Sensor adapters use a separate client-scoped ingestion key.

## Telemetry

`POST /api/telemetry`

Headers: `Content-Type: application/json`, `X-Sensor-Key: <client key>`.

```json
{
  "event_id": "unique-event-id",
  "room_id": "room-uuid-from-the-editor",
  "sensor_id": "registered-sensor-uuid",
  "source": "isaacsim",
  "captured_at": "2026-10-01T12:00:00Z",
  "present": true,
  "count": 3,
  "confidence": null,
  "calibrated": false,
  "lower_count": null,
  "upper_count": null,
  "positions": [{ "x": 4, "y": 6 }],
  "duration_seconds": 5,
  "event_type": "entry"
}
```

Use a current timestamp when sending the example. The API rejects timestamps more than 60 seconds in the future.

| Field | Meaning |
|---|---|
| `event_id` | Stable ID for this event. Reuse the ID on retries. Unique per client and source. |
| `room_id` | Persisted room owned by the client associated with the ingestion key. |
| `sensor_id` | Sensor marker registered to that room. For fused output, register a fused room-estimate marker. |
| `source` | `physical` or `isaacsim`. Browser demo events use a separate internal endpoint. |
| `captured_at` | ISO timestamp including a time zone; stored as UTC. Map simulation time into the agreed wall-clock timeline. |
| `present` | Boolean presence estimate. Must agree with `count` when a count is available. |
| `count` | Nonnegative integer or `null` for presence-only sensors. Never substitute zero for unknown. |
| `confidence` | Optional score between 0 and 1 supplied by the upstream model. This is not automatically measured accuracy. |
| `calibrated` | Whether the upstream model has calibrated the supplied uncertainty values. Defaults to false. |
| `lower_count`, `upper_count` | Both nullable, or ordered nonnegative integer bounds containing the count estimate. Define the coverage level with the algorithm team. |
| `positions` | Optional room-local coordinates between 0 and 1. Origin is upper-left. Saved for future spatial heatmaps. |
| `duration_seconds` | Nonoverlapping represented observation duration, 0–300 seconds. Zero means no duration is credited to the heatmap. |
| `event_type` | `reading`, `entry`, or `exit`. Only explicit `entry` events count as recorded entries. |

Successful insertion returns `201 {"accepted":true,"duplicate":false}`. A retry of the same event returns `200` with `duplicate:true`. Invalid observations return 422; inaccessible rooms/sensors return 404; invalid keys return 401.

Send **one processed occupancy estimate per room per interval**. Do not send multiple overlapping raw sensor observations as separate fused room counts: this skeleton does not combine them, and overlapping duration windows would double-count heatmap exposure. Confidence calibration, raw-pixel interpretation, and fusion remain upstream responsibilities.

Older packets are retained for history but do not replace the latest room snapshot or generate new transition alerts. Periodic occupied readings do not repeatedly generate alerts. A distinct explicit entry event may generate another alert even while a restricted room remains occupied.

## Browser endpoints

| Method | Endpoint | Behavior |
|---|---|---|
| GET | `/api/session` | Current user and CSRF token; indicates whether initial setup is required. |
| POST | `/api/setup` | Create the first account and building only once. |
| POST | `/api/login` | Start an eight-hour session; invalid attempts are rate-limited. |
| POST | `/api/logout` | Invalidate the current session. |
| GET | `/api/buildings` | Buildings belonging to the signed-in client. |
| GET | `/api/rooms?building_id=…` | Room geometry, restriction settings, and registered sensor markers. |
| POST | `/api/rooms` | Create a room with building ID, name, capacity, restriction flag, and normalized geometry. |
| PATCH | `/api/rooms/:id` | Save all editable room fields. |
| POST | `/api/sensors` | Register a named presence, thermal, optical, or fused marker at a room-local position. |
| PATCH | `/api/sensors/:id` | Update a sensor marker's normalized x/y position. |
| GET | `/api/floor-plan?building_id=…` | Authenticated image bytes. |
| POST | `/api/floor-plan` | Save `{building_id,type,data}`; data is base64 PNG/JPG, at most 5 MB decoded. |
| GET | `/api/dashboard?building_id=…&source=…&room_id=…` | Building snapshots, 24-hour heatmap aggregates, selected-room forecast, and alert history. |
| PATCH | `/api/alerts/:id` | Acknowledge a saved alert; idempotent. |
| POST | `/api/demo/step` | Advance synthetic readings in the client's selected building. Disabled when demo mode is off. |
| GET | `/api/health` | Minimal unauthenticated availability response. |

Room geometry uses building-local normalized coordinates: `x`, `y`, `width`, `height` are values in meters, with offsets being from the building's center; rooms must remain inside the floor plan and not overlap with other rooms. Room capacity is a positive integer. Sensor coordinates are relative to the building.

Current values are classified stale after **60 seconds** from capture. Historical heatmaps describe observed periods rather than claiming continuous coverage. The dashboard exposes observed minutes so later views can show coverage explicitly.


## Sensor pose contract

`POST /api/sensors` requires `room_id`, `name`, `type`, `x`, `y`, and `rotation`.
`PATCH /api/sensors/:id` requires the complete editable pose: `x`, `y`, and `rotation`.
`x` and `y` are building-relative offsets in meters, with 0,0 being the building's denter; `rotation` and `pitch` are a finite JSON numbers in `[0, 360)` degrees. Numeric strings, null, missing rotation, negative values, and 360 or greater return 422. Decimal headings are supported. This is an absolute heading, clockwise from up: 0 up, 90 right, 180 down, 270 left, matching Sensor_Hub yaw on its map.

Sensor creation, numerical pose editing, and drag-to-move all send a numeric rotation. Dragging preserves the existing heading. The arrow rotates inside the marker so positioning is unchanged. `GET /api/rooms` includes the saved rotation in each sensor. Existing six-column databases are migrated on startup, retaining all records and assigning existing markers the documented default heading of 0 degrees. This default is a layout value, not a claim of calibrated hardware orientation.

These changes cover dashboard configuration and persistence. They do not add the Sensor_Hub configuration/telemetry bridge or change its yaw validation.
