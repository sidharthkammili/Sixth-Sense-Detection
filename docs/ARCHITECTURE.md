# Local MVP architecture

```mermaid
flowchart TD
    P[Physical sensors] --> F[Room estimate adapter]
    S[Isaac Sim observations] --> F
    F --> A[Local ingestion API]
    A --> D[SQLite database]
    D --> W[Browser dashboard]
    D --> V[Validation comparisons]
    G[Independent ground truth] --> V
```

The hardware/algorithm team owns the adapter and sensor fusion. This repository owns the ingestion contract, local persistence, client authorization, browser display, basic prediction, and alert lifecycle. Ground truth is an independent test input, never an occupancy-estimation shortcut.

## Data boundaries

- A client owns its building; a building owns rooms; rooms own sensor markers, readings, and alerts.
- Session identity determines client ownership on every browser read and write. A browser-supplied client ID is never used for authorization.
- An ingestion key identifies one client. Telemetry must reference a sensor and room belonging to that client.
- Raw camera frames and identifiable imagery are not stored by the dashboard. The uploaded image is a building floor plan.
- Physical, simulated, and demo streams use distinct source labels and separate snapshots, alerts, heatmap aggregates, and prediction histories.

## Matching real and virtual rooms

1. Measure a physical room and characterize sensor range, mounting pose, sampling rate, blind spots, and noise.
2. Create the corresponding Isaac Sim room and establish its coordinate origin, scale, axes, and units.
3. Record the mapping from its scene object paths to the dashboard's stable room and sensor IDs in the adapter configuration.
4. Convert simulator positions into normalized room-local coordinates; normalize all capture times to UTC.
5. Send both pipelines' estimates through the same API. Select their feeds separately for comparison.
6. Compare with independent physical tallies and simulator truth. Validate the simulated sensor model against physical observations before making real-world claims.

The floor-plan editor establishes 2D layout and placement. It does not automatically reconstruct walls, recognize rooms in uploaded images, or configure NVIDIA sensor physics.

## Integration milestones

1. Replace the manual telemetry helper with the real sensor/Isaac Sim adapters.
2. Agree on confidence calibration and count-interval coverage with the algorithm team.
3. Add spatial heatmap aggregation when room-local positions are dependable.
4. Extend the store to the proposal's PostgreSQL deployment while retaining the API.
5. Add building-local time zones and richer forecasting features if evaluation justifies them.
6. Add per-device heartbeat reporting, operational account administration, and recovery procedures for the final deployment.

No Cloudflare, cloud database, or hosted identity dependency is required to run this skeleton.
