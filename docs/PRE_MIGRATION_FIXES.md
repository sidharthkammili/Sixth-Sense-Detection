# Pre-migration baseline review

Starting baseline: `91e752fa2cf7195d6cd17a4e9e373bd346b7edd7` on `feature/react-migration`.

This review does not authorize or start React, Tailwind or Vite work. Koen's approval must be explicitly relayed by Sid before migration begins.

## Checkout and execution environment

- Original checkout: `C:/Users/sidha/capstone-projects/Sixth-Sense-Detection-clusters`.
- Original working tree was clean. No applicable AGENTS.md was found.
- Node 24.19.0; npm 11.17.0. Workspaces are `backend`, `frontend`, `common/contracts`.
- The original checkout and Git common directory are owned by Administrators. This process has read/execute access, but cannot write builds or create a branch there. A direct branch attempt failed with permission denied; no original ref changed.
- Review checkout: `C:/Users/sidha/AppData/Local/CodexReviews/Sixth-Sense-pre-migration-91e752f`, branch `pre-migration-fixes`, created at the exact starting SHA. A read-only Git bundle export was used because direct local cloning of the protected worktree was rejected by Git's ownership checks. No global Git safety configuration or Windows permissions were changed.
- All changes and commits described below are in that separate local clone. The original checkout remains on its original branch and SHA. Nothing was pushed or merged.
- Existing lockfile dependencies were installed with `npm ci --offline` in the review clone. No migration dependencies were added and the lockfile did not change.
- Runtime checks use disposable `ssd-regression-*`, `ssd-runner-*` or `ssd-browser-*` temporary directories. The development database and .env contents were not used as test data. Credentials are randomly generated in tests and never printed.

## Active application and commands at the starting baseline

- Root `start`: `node --env-file-if-exists=.env backend/dist/server/index.js`; source entry is `backend/src/server/index.ts` and factory is `app.ts`.
- Mounted TypeScript routes: session, buildings, rooms, sensors, dashboard/floor-plan, alerts, clusters. Telemetry/demo remain .mjs. `/api/health` is public; browser API groups use cookie authentication and CSRF.
- Current frontend: native modules and CSS under `frontend/src/public`, served by Express. There is no React implementation, frontend build script or lint script.
- Frontend requests use relative JSON fetch, session CSRF, POST clusters for initial sensors, complete intended rosters on editor saves, and partial sensor PATCH. Rooms are read through `response.rooms`. It never calls deprecated POST sensors or the unfinished demo-step endpoint.
- Contracts emit ESM/declarations to `common/contracts/dist`; root and resource subpath exports, including dashboard, resolve to those builds. Backend references the contracts project.
- Supported installation: root `npm ci`. Contracts: `npm run build --workspace=@ssd/contracts`. Backend: `npm run build`. Type checks: `npm run typecheck`, `npm run typecheck --workspace=@ssd/contracts`, and `npm exec -- tsc --noEmit -p frontend/tsconfig.json`.

| Baseline command | Actual result |
| --- | --- |
| `npm ls --depth=0` | Installed dependencies and all three workspace links resolve. |
| Contracts/backend builds in original checkout | Failed with access denied writing administrator-owned outputs. Follow-on missing exports came from stale compiled contracts, not a demonstrated source defect. |
| `npm ci --offline` in writable review clone | Passed; 85 packages installed, 0 reported vulnerabilities. |
| Contracts build, root backend build, backend/contracts/frontend type checks in review clone | Passed on the unchanged baseline. |
| `npm run check` | Failed: refers to missing `backend/scripts/check.mjs`. The relocated script also computes the wrong root and still names obsolete directories. |
| `npm test` | Exited 0 with **0 tests**. No tracked test sources exist in this baseline; earlier 30-test results are not applicable. |
| `npm run dev` | Failed: delegated backend `dev` script does not exist. Remains outside the focused repairs below. |
| React build/lint | Not applicable; no React client/scripts exist. |
| Browser setup on unchanged baseline | Account creation succeeds, then the page displays `Cannot read properties of undefined (reading 'map')`. |

## Successful fixes and evidence

Every application fix was reproduced before changing it and received a focused regression test. Public schema mismatches are classified as contract compatibility issues, not evidence of failed physical monitoring. No meaningful test was removed or weakened; the new suite replaces the baseline's zero-test discovery with actual isolated HTTP coverage.

| Issue | Evidence and user impact | Attempt/result | Commit | Changed files | Verification |
| --- | --- | --- | --- | --- | --- |
| Broken checks and zero-test baseline | Check path fails; npm test reports success without exercising anything. | Correct paths, guard test discovery, add real auth/session smoke coverage. Passed. | `fd0387a90283141cd31fbcee5262871def2605b2` | package.json; backend/src/scripts/{check,test}.mjs; backend/src/tests/auth.test.mjs; tests/helpers/workspace.mjs | `npm run check`; `npm test` |
| Rooms wire envelope | GET returns `{result}` but existing loadClusterRooms calls roomsWithClusters(response.rooms). Browser setup then fails. | Return `{rooms}` and describe GET/POST envelopes accurately. Passed. | `5537d19b4b9aa7f74d4a4752cc8dc885704b60f3` | routes/rooms.ts; contracts/src/rooms.ts; tests/rooms.test.mjs | Compiled rooms test; browser setup/room load |
| Missing readings treated as missing resources | Empty building and configured room without readings return 404, blocking overview/editor navigation. | Return an empty building or `latest:null`, unknown coverage and absent forecast estimates. Passed. | `45f56c98626fbe5a0437a276ecd113990e2980f1` | routes/dashboard.ts; tests/dashboard.test.mjs | Compiled dashboard tests; browser empty/unknown overview |
| Sensor PATCH loses identity or fails on old schema | Upsert fails with name NOT NULL; name updates are ignored; type changes can create null-ID records. Response omits required pose fields. | UPDATE the addressed ID; preserve omitted fields, validate editable fields and uniqueness, retain current/destination permission checks. Passed on fresh and existing NOT NULL-name schemas with explicit z/pitch. | `6bc4ef293368c5a894dca54ed8751c1cb8fe6305` | routes/sensors.ts; contracts/src/sensors.ts; tests/sensors.test.mjs; tests/helpers/workspace.mjs | Compiled sensor tests, including boundaries and CSRF |
| Invalid complete room geometry | Current Zod field validation accepts x=0.9 with width=0.4 and fractional capacity. Saved rooms can leave the plan. | Restore complete-geometry validation; validate merged geometry for partial PATCH and integer capacity. Passed. | `d60efa1fb2692ee50381a4ea93c2f380da916600` | routes/rooms.ts; contracts/src/rooms.ts; tests/geometry.test.mjs | Compiled geometry test; valid minimum-size room and name-only update |
| Cluster-scoped wire identities | POST does not require cluster_id, but equivalent full-roster PATCH returns 400 without it. Response parsing rejects absent sensor cluster_id and drops room_id. | Use the same path-inherited configuration shape for PATCH; include parent identities in projections/contracts. Passed. Existing optional-roster policy retained. | `993fc499cc1a7a596ff95f7ac4b1d1210820bfb6` | routes/clusters.ts; contracts/src/clusters.ts; tests/clusters.test.mjs | Compiled cluster tests: create/read, complete rosters, disable/re-enable, room moves, CSRF |
| Missing floor-plan image | A real building with NULL image fields returns 400 from row-schema parsing rather than 404. | Check bytes/metadata before parsing. Passed. | `55957d42c416033ce16f078bc0432d37a79c72c2` | routes/dashboard.ts; tests/floor-plan.test.mjs | Missing image, exact uploaded bytes/MIME, authentication and viewer write rejection |
| Client validation becomes HTTP 500 | Remaining .mjs helpers attach status to ordinary Errors; middleware ignores it. Malformed JSON is also misclassified. | Preserve valid HTTP error statuses; retain Zod handling and generic internal-error messages. Passed. | `55db6ba167bccc88adbf09a507140dea3d8af62b` | middleware/error-handler.ts; tests/errors.test.mjs | Invalid raw telemetry 422; malformed JSON 400 |
| Orphaned compiled tests | While splitting this review's own tests, an old emitted test remained after its source was removed. This exposed an issue in the initial new runner. | Discover current source tests, require corresponding build outputs, and reject zero sources even with stale outputs. Passed. No old test assertion was hidden or weakened. | `f6aabfe895614dada4ee65500d547d5fe020fce5` | scripts/test.mjs; tests/baseline-runner.test.mjs | Isolated runner fixture with no sources and an orphaned compiled test must exit 1 |
| Nullable building plan metadata | Actual new-building HTTP response fails BuildingsResponseSchema at plan_type. | Represent absent image metadata as nullable. Passed; no database or response change. | `009035571cc2f7335d92d8360d622d5ba830a80a` | contracts/src/buildings.ts; tests/building-contract.test.mjs | Actual new-building response validates |
| Decoded dashboard positions | Actual HTTP snapshot returns a decoded array; LatestReadingSchema incorrectly expects a stored JSON string. | Describe the decoded array separately from the database-row schema, without prescribing coordinate element semantics. Passed. | `1c0f8d6bf91b6c55fa420e61656285ebc0b0981e` | contracts/src/dashboard.ts; tests/monitoring-contracts.test.mjs | Explicit normalized fixtures retain staleness, source-separated history/alerts and idempotent acknowledgement |
| Permission regression coverage | Verify preservation of current/destination ownership after configuration fixes; do not infer safety merely from type checks. | Added real two-owner/viewer HTTP checks. Passed; no authorization implementation change. | `187e416d9da6bb28f825ad0233cec9e3f68facc0` | tests/ownership.test.mjs | Cross-building listing, cluster/sensor moves, pose writes and alert acknowledgement rejected; viewer configuration writes rejected |

Paths abbreviated in the table use `backend/src/server`, `backend/src/tests`, `backend/src/scripts` and `common/contracts` respectively. Use `git show --stat <commit>` for exact paths.

### Attempts and limits

- A direct branch creation and original-directory builds failed because of filesystem permissions. Investigation continued in the writable clone; no permissions or original sources were changed.
- The first sensor fix exposed an existing incorrect Express Request generic once id was removed from the editable body schema. The route's path/body generic was corrected before its successful commit; no failed variant remains.
- The first runner used compiled-output discovery. An orphaned output from this review's temporary test split exposed the weakness; the dedicated follow-up above fixes it and adds a zero-test regression.
- Builds can retain ignored stale artifacts. Tests now select current source names rather than trusting every emitted file. No stale tests are used as passing baseline evidence.
- Compatibility changes are deliberate: GET rooms restores the envelope the current UI consumes; sensor PATCH rejects empty/ID-only/unknown-field bodies and conflicting destination types, while retaining valid partial edits; new room writes reject fractional capacity and out-of-bounds complete geometry. No saved rows are rewritten. Existing schemas with z/pitch and NOT NULL names work without a schema rewrite; pre-z/pitch databases remain a separate migration decision.
- Automatic approval review blocked both recursive and explicit cleanup of the disposable browser fixture directory `C:/Users/sidha/AppData/Local/Temp/ssd-browser-9kvqSw` with the generic reason `blocked by policy`. That stopped server was force-terminated after its stdin was found closed; its three SQLite test files remain there. No further deletion workaround was attempted. Other isolated test and browser databases closed/removed normally.

## Previous findings reclassified on this baseline

| Earlier finding | Current evidence/status |
| --- | --- |
| Setup stores fields in wrong order | Already fixed upstream. Actual stored name/email and password verification pass. |
| Login names typo / public password hash | Already fixed upstream. Actual login works; setup/login/session users exclude password_hash. |
| Cluster POST requires generated cluster_id | Already fixed upstream. Explicit z/pitch payload without cluster_id returns 201. |
| Synchronization SQL, truncated path ID, lost room move | Already fixed upstream. Real HTTP persistence checks pass. |
| Room-only cluster PATCH should fail | Outdated assumption: merged contract explicitly makes sensors optional and preserves an absent roster. No policy change made. Existing frontend still sends its complete intended roster. |
| Empty/duplicate submitted roster | Current server accepts these; explicit empty roster disables all active sensors and duplicates resolve through type-keyed upsert. Existing UI rejects empty/duplicate selections. Preserve behavior pending Koen's policy decision rather than labeling all cases critical. |
| Room schema requires room z / numeric room ID | Already fixed upstream. Current RoomSchema has string ID and no room z. |
| Viewer floor-plan writes | Already fixed upstream. Actual viewer upload returns 403. Current dashboard/image read role restrictions are also intentional source behavior and were not relaxed. |
| Alert acknowledgement uses removed client model | Already fixed upstream. Membership-based acknowledgement works and is idempotent. |
| Telemetry missing now import | Already fixed upstream by using new Date().toISOString(). An asleep packet stores successfully. |
| Device credential mismatch | Still reproduced, but source explicitly marks identifier-based authentication as a prototype placeholder. Returned credential gives 401; identifier gives 201. Do not claim operational hardware credentials. No undocumented authentication cutover made. |
| Raw telemetry versus normalized occupancy | Missing integration remains. One asleep test packet gives one raw row, zero normalized readings. No occupancy algorithm was added. |
| Sensor pose persistence | Fixed here for fresh and older NOT NULL-name schemas that already contain z/pitch. This does not migrate databases missing those columns. |
| Ordinary errors lose HTTP status | Fixed here. |
| Conflict markers in .gitignore | Still present in the starting tracked file. Recorded as a source hygiene concern, not the cause of the original ACL failures; unrelated ignore-policy cleanup was not bundled. |

## Frontend-only issues and decisions still needed

1. **z/pitch interface and old databases:** actual frontend clusterPayload emits `{type,x,y,rotation}`. Current backend deliberately requires explicit z and pitch, so the real form returns 403 `Invalid Request Shape`. Browser reproduction confirms this. The browser failure is a frontend/contract mismatch, not proof that the corrected backend POST is broken. Units, authoring UI and compatibility/backfill rules need Koen/Sid agreement. No zero/default values or migration semantics were invented. A temporary pre-z/pitch database with saved sensors still returns 500 `no such column: z` on GET clusters; original data was not modified.
2. **Simulation identifier:** current frontend and obsolete simulator helper send `isaac_sim`; current DataSourceSchema accepts `isaacsim`. Actual old selector value returns 400. Agree on the external adapter identifier before updating the frontend/helper or supporting aliases. This review changes neither identifier nor saved histories.
3. **Roster policy:** preserve optional server rosters and existing frontend complete-roster serialization. Decide explicitly whether empty or duplicate arrays should be rejected server-side before changing that policy.
4. **Hardware integration:** resolve credential rollout, top-level raw telemetry validation/source attribution, disabled-device handling, and raw-to-normalized processing. The returned credential is not currently accepted. No physical/Isaac parity or accuracy claim is supported.
5. **Calibration/spatial semantics:** calibration is not persisted in normalized readings; decoded coordinate element semantics remain an adapter decision. Values are not fabricated or relabeled as calibrated.
6. **Separate tooling maintenance:** root dev still delegates to a missing backend dev script. Administrative/simulator commands still name removed paths/models. These unrelated legacy tools were not repaired. Root production start works after a build with an explicit temporary data directory.

## Reproduction and verification

Run from the writable review checkout:

```powershell
npm ci --offline
npm run build --workspace=@ssd/contracts
npm run build
npm run typecheck
npm run typecheck --workspace=@ssd/contracts
npm exec -- tsc --noEmit -p frontend/tsconfig.json
npm run check
npm test
```

For one issue, build first and run its compiled test, for example:

```powershell
npm run build
node --test backend/dist/tests/sensors.test.mjs
node --test backend/dist/tests/clusters.test.mjs
node --test backend/dist/tests/dashboard.test.mjs
```

All committed tests create isolated temporary databases automatically. Do not run account scripts, simulators or startup against a development data directory as a substitute for these tests.

Browser checks used an isolated demo-disabled server, not the development database:

- Before fixes: setup persists the account but fails at room mapping.
- After fixes: setup, login, logout, session restoration, room creation and room-name save work. Overview shows Unknown, absent confidence and unavailable forecasts when no readings exist.
- Remaining cluster-form z/pitch mismatch is visibly reproduced as Invalid Request Shape.
- HTTP tests verify upload/image bytes, configuration, permissions and acknowledgement. Browser upload, drag/resize, sensor dragging and mobile layouts were not exhaustively tested. Sensor UI workflows cannot be completed until the z/pitch mismatch is resolved.
- Browser proof image is outside Git: `C:/Users/sidha/AppData/Local/CodexReviews/pre-migration-browser-proof.png`.

Final verification: shared/backend builds, all three type checks, syntax/asset checks and **17 tests pass, 0 fail, 0 skipped**. The exact compiled startup command used by npm start was also launched with a new temporary SSD_DATA_DIR, demo disabled and a temporary port: health returned 200/status ok, and the fixture was removed. All 9 public contracts export paths resolved. These are new meaningful tests on this baseline, not a claim that the former 30-test suite still exists. Synthetic normalized fixtures exercise presentation and persistence only; they are not proof of successful raw sensor ingestion.

## Review and handoff

```powershell
git -C "C:/Users/sidha/AppData/Local/CodexReviews/Sixth-Sense-pre-migration-91e752f" log --oneline 91e752fa2cf7195d6cd17a4e9e373bd346b7edd7..pre-migration-fixes
git -C "C:/Users/sidha/AppData/Local/CodexReviews/Sixth-Sense-pre-migration-91e752f" diff --stat 91e752fa2cf7195d6cd17a4e9e373bd346b7edd7..pre-migration-fixes
git -C "C:/Users/sidha/AppData/Local/CodexReviews/Sixth-Sense-pre-migration-91e752f" show <commit>
```

The review branch supports authentication, room editing, uploads, unknown-state dashboards and explicit-schema configuration through HTTP. It does not yet support the entire existing frontend cluster workflow or end-to-end monitoring. Do not merge automatically, push, open a PR or begin migration based on passing checks.

React/Tailwind/Vite migration has not started. Awaiting Koen's approval, to be relayed by Sid.
