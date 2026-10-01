# Accountability and validation plan

The dashboard exposes all four required outputs. Display correctness and measurement accuracy are separate acceptance checks.

## Repeatable checks

| Output | Independent reference | Measurement |
|---|---|---|
| Presence/headcount | Physical proctor tally or Isaac Sim agent count | Presence accuracy, occupied-room recall, count MAE, exact-count rate. |
| Current count interval | Same independent count logs | Fraction of true counts within the reported interval; report interval width too. |
| Room activity heatmap | Known entry events and occupancy intervals | Entry-event count error and occupied/observed duration error. Repeated periodic readings must not become visits. |
| Occupancy prediction | Later observations held out from training | MAE in people and coverage/width of prediction intervals, per room and data source. |
| Restricted-room alerts | Timestamped true entries into restricted rooms | Missed events, false alerts, duplicate alerts, and capture-to-display delay. |
| Fault handling | Deliberately stop or reorder observations | No readings means unknown; stale after 60 seconds; delayed packets preserve current state. |

## Simulation procedure

1. Use fixed scenario seeds, room geometry, sensor placements, and documented sample cadence.
2. Record simulator ground truth separately from simulated sensor observations. Include empty rooms, stationary people, entries/exits, crowds, occlusions, and sensor/network failures.
3. Have the fusion adapter process observations using the same logic as the physical pipeline.
4. Send its estimates through the dashboard API, using stable event IDs so retries can be detected.
5. Compare persisted readings, aggregate heatmaps, and alert logs against the separate truth logs.
6. Repeat the same scenarios in the physical test room where feasible, and compare simulation fidelity.

For latency, record capture time, API receipt time, saved alert time, and actual browser display time. API insertion alone is not proof that the browser displayed an alert within the deadline; the frontend currently polls every five seconds.

## Forecast semantics

For each UTC hour, average that hour's readings within each day. Fit:

`headcount = intercept + slope × elapsed_days`

Require at least three days for that hour. Use the earliest 80% of days as the evaluation training set and the latest 20% as the holdout. An hour needs at least three training days before its holdout metrics are reported. Fit all available days only for the future forecast. The interval accounts for residual noise and uncertainty in the fitted trend using a Student-t multiplier. It is an approximate 95% **prediction interval**, subject to linear-regression assumptions; clipping negative values at zero changes boundary behavior and should be evaluated.

MAE is measured in people. It is not an accuracy percentage, occupancy probability, or confidence score. More observations do not guarantee monotonically improving performance. The proposed initial “around 50%” accuracy goal needs an agreed definition before it can become an acceptance threshold.

## Requirements to reconcile with the team

- Presence accuracy appears as both 90% and 95% in the proposal. The prototype validation view uses 90% as the baseline target.
- Detection, processing, and output-display delays have different limits. Agree on the final end-to-end deadlines.
- Optical cameras are permitted in one proposal section and prohibited in another. Resolve the intended privacy policy before connecting that feed.
- Define whether predicted “filled” means any presence, expected headcount, or reaching room capacity. This MVP forecasts headcount.
- Agree on a coverage level and calibration procedure for current count intervals. The dashboard cannot derive these from presence-only measurements.

## Automated checks in this repository

`npm test` verifies account setup, sessions, CSRF, cross-client isolation, room and sensor persistence, image upload authorization, telemetry authentication, input validation, duplicate suppression, restricted-room transitions and reentry, stale/out-of-order readings, duration aggregation, and linear-regression behavior against known data.

These tests verify the software skeleton. They do not certify physical sensor accuracy or simulator fidelity. Optional browser WebMCP tools are feature-detected; support must be checked in a browser that implements that API before relying on them.
