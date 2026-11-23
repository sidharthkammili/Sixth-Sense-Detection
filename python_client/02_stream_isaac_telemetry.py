"""
02_stream_isaac_telemetry.py

Streams Isaac Sim JSONL sensor data to the Sixth Sense backend.

Each simulated cluster is sent in its OWN POST /api/telemetry request.

Uses:
    sixthsense_isaac_state.json
created by:
    01_setup_isaac_server.py

The telemetry payload matches telemetry.mjs:

{
  "cluster_id": "...",
  "captured_at": "...Z",
  "awake": true,
  "readings": {
    "thermal": {
      "width": 32,
      "height": 24,
      "unit": "celsius",
      "values": [768 numbers]
    },
    "mmwave": {
      "motion": bool,
      "targets": int,
      "range_m": float,
      "energy": int
    },
    "husky": {
      "count": int,
      "boxes": [
        {"x":int, "y":int, "w":int, "h":int, "id":int}
      ]
    }
  }
}

Run:
    python 02_stream_isaac_telemetry.py

Stop with Ctrl+C.
"""

from __future__ import annotations

from pathlib import Path
import glob
import json
import os
import time

import SixthSense_fixed
from SixthSense_fixed import (
    load_state,
    send_cluster_telemetry,
    unix_ms_to_iso_utc,
)


# ============================================================================
# CONFIG
# ============================================================================

ISAAC_DATASET_DIR = r"D:/Capstone/MLDataset_Hospital/raw"

STATE_PATH = Path(__file__).with_name(
    "sixthsense_isaac_state.json"
)

POLL_INTERVAL_S = 0.10

# Your current request says simulated clusters should send:
#   awake = true
#   readings = thermal + mmwave + husky
#
# Leave True to always send all 3 sensor readings.
ALWAYS_AWAKE = True

# Set None to send ALL created clusters.
#
# Example to test only one:
# SELECTED_SIM_CLUSTERS = {"HOSPITAL_NODE_01"}
SELECTED_SIM_CLUSTERS = None

# Rate limit per cluster using simulation time.
# 0.25 sec = approximately 4 requests/second PER cluster.
# Set 0.0 to send every exported record.
SEND_INTERVAL_SIM_S = 0.25

# When this script first starts:
# False -> begin at end of current newest file and send only new data.
# True  -> replay newest episode from its beginning.
REPLAY_CURRENT_EPISODE = False


# ============================================================================
# SCHEMA CONVERSION
# ============================================================================

def finite_number(
    value,
) -> bool:
    return (
        isinstance(
            value,
            (int, float),
        )
        and not isinstance(
            value,
            bool,
        )
        and value == value
        and value not in (
            float("inf"),
            float("-inf"),
        )
    )


def thermal_to_server(
    thermal: dict,
) -> dict:
    values = thermal.get(
        "pixels_c",
        [],
    )

    if len(values) != 768:
        raise ValueError(
            "Thermal pixels_c must contain exactly 768 values"
        )

    clean = []

    for value in values:
        if (
            finite_number(value)
            and -40.0
            <= float(value)
            <= 300.0
        ):
            clean.append(
                float(value)
            )
        else:
            clean.append(
                24.0
            )

    return {
        "width": 32,
        "height": 24,
        "unit": "celsius",
        "values": clean,
    }


def mmwave_to_server(
    mmwave: dict,
) -> dict:
    return {
        "motion":
            bool(
                mmwave.get(
                    "motion",
                    False,
                )
            ),

        "targets":
            max(
                0,
                min(
                    1000,
                    int(
                        mmwave.get(
                            "targets",
                            0,
                        )
                    ),
                ),
            ),

        "range_m":
            max(
                0.0,
                min(
                    100.0,
                    float(
                        mmwave.get(
                            "range_m",
                            0.0,
                        )
                    ),
                ),
            ),

        "energy":
            max(
                0,
                min(
                    0xFFFFFFFF,
                    int(
                        mmwave.get(
                            "energy",
                            0,
                        )
                    ),
                ),
            ),
    }


def husky_to_server(
    husky: dict,
) -> dict:
    boxes = []

    for source in husky.get(
        "boxes",
        [],
    )[:100]:
        try:
            box = {
                "x":
                    int(
                        source[
                            "xCenter"
                        ]
                    ),

                "y":
                    int(
                        source[
                            "yCenter"
                        ]
                    ),

                "w":
                    int(
                        source[
                            "width"
                        ]
                    ),

                "h":
                    int(
                        source[
                            "height"
                        ]
                    ),

                "id":
                    int(
                        source[
                            "ID"
                        ]
                    ),
            }
        except Exception:
            continue

        # Match telemetry.mjs validation.
        box["x"] = max(
            0,
            min(
                319,
                box["x"],
            ),
        )

        box["y"] = max(
            0,
            min(
                239,
                box["y"],
            ),
        )

        box["w"] = max(
            1,
            min(
                320,
                box["w"],
            ),
        )

        box["h"] = max(
            1,
            min(
                240,
                box["h"],
            ),
        )

        box["id"] = max(
            0,
            box["id"],
        )

        boxes.append(
            box
        )

    return {
        "count":
            len(boxes),

        "boxes":
            boxes,
    }


def readings_from_cluster(
    cluster: dict,
) -> dict:
    return {
        "thermal":
            thermal_to_server(
                cluster.get(
                    "thermal",
                    {},
                )
            ),

        "mmwave":
            mmwave_to_server(
                cluster.get(
                    "mmwave",
                    {},
                )
            ),

        "husky":
            husky_to_server(
                cluster.get(
                    "husky",
                    {},
                )
            ),
    }


# ============================================================================
# JSONL FOLLOWER
# ============================================================================

def newest_episode_file() -> Path | None:
    pattern = os.path.join(
        ISAAC_DATASET_DIR,
        "sim_episode_*.jsonl",
    )

    files = glob.glob(
        pattern
    )

    if not files:
        return None

    # Modification time, NOT largest episode number.
    return Path(
        max(
            files,
            key=os.path.getmtime,
        )
    )


def simulation_time(
    row: dict,
) -> float:
    try:
        return float(
            row.get(
                "simulation_time_s",
                0.0,
            )
        )
    except Exception:
        return 0.0


class EpisodeFollower:
    def __init__(self):
        self.path = None
        self.handle = None
        self.position = 0
        self.first_open = True

    def close(self):
        if self.handle:
            try:
                self.handle.close()
            except Exception:
                pass

        self.path = None
        self.handle = None
        self.position = 0

    def refresh(self):
        newest = (
            newest_episode_file()
        )

        if newest is None:
            return

        if newest != self.path:
            self._open(
                newest,
                from_start=(
                    REPLAY_CURRENT_EPISODE
                    if self.first_open
                    else True
                ),
            )

            self.first_open = False

            return

        if (
            self.handle
            and newest.exists()
            and newest.stat().st_size
            < self.position
        ):
            # Campaign recreated/truncated the same filename.
            self._open(
                newest,
                from_start=True,
            )

    def _open(
        self,
        path: Path,
        from_start: bool,
    ):
        if self.handle:
            self.handle.close()

        self.path = path
        self.handle = path.open(
            "r",
            encoding="utf-8",
        )

        if from_start:
            self.handle.seek(
                0
            )
            mode = "from beginning"
        else:
            self.handle.seek(
                0,
                os.SEEK_END,
            )
            mode = "new data only"

        self.position = (
            self.handle.tell()
        )

        print(
            "Following:",
            path,
            f"({mode})",
        )

    def read_available(
        self,
    ) -> list[dict]:
        if not self.handle:
            return []

        rows = []

        while True:
            start = (
                self.handle.tell()
            )

            line = (
                self.handle.readline()
            )

            if not line:
                self.handle.seek(
                    start
                )

                self.position = (
                    start
                )

                break

            if not line.strip():
                continue

            try:
                row = json.loads(
                    line
                )
            except json.JSONDecodeError:
                # Writer may still be finishing the current line.
                self.handle.seek(
                    start
                )
                self.position = (
                    start
                )
                break

            self.position = (
                self.handle.tell()
            )

            rows.append(
                row
            )

        return rows


# ============================================================================
# MAIN STREAM LOOP
# ============================================================================

def main():
    state = load_state(
        STATE_PATH
    )

    # Ensure telemetry goes to the exact backend used by setup.
    saved_backend = (
        state.get(
            "backend_url"
        )
    )

    if saved_backend:
        SixthSense.BACKEND_URL = (
            saved_backend.rstrip("/")
        )

    clusters_state = state.get(
        "clusters",
        {},
    )

    if not clusters_state:
        raise RuntimeError(
            "State file contains no clusters. "
            "Run 01_setup_isaac_server.py first."
        )

    print("=" * 72)
    print("ISAAC -> SIXTH SENSE TELEMETRY STREAM")
    print(
        "Backend:",
        SixthSense.BACKEND_URL,
    )
    print(
        "State:",
        STATE_PATH,
    )
    print("=" * 72)

    follower = (
        EpisodeFollower()
    )

    # cluster -> last simulation timestamp sent
    last_sent = {}

    total_sent = 0
    total_failed = 0

    try:
        while True:
            follower.refresh()

            rows = (
                follower.read_available()
            )

            for row in rows:
                sim_time = (
                    simulation_time(
                        row
                    )
                )

                for cluster in row.get(
                    "clusters",
                    [],
                ):
                    sim_id = cluster.get(
                        "cluster_id"
                    )

                    if not sim_id:
                        continue

                    if (
                        SELECTED_SIM_CLUSTERS
                        is not None
                        and sim_id
                        not in SELECTED_SIM_CLUSTERS
                    ):
                        continue

                    server_config = (
                        clusters_state.get(
                            sim_id
                        )
                    )

                    if not server_config:
                        print(
                            "Skipping unregistered simulation cluster:",
                            sim_id,
                        )
                        continue

                    previous = (
                        last_sent.get(
                            sim_id
                        )
                    )

                    if (
                        SEND_INTERVAL_SIM_S
                        > 0.0
                        and previous is not None
                        and sim_time >= previous
                        and (
                            sim_time - previous
                            < SEND_INTERVAL_SIM_S
                        )
                    ):
                        continue

                    # New episode / reset.
                    if (
                        previous is not None
                        and sim_time < previous
                    ):
                        previous = None

                    captured_at = (
                        unix_ms_to_iso_utc(
                            cluster.get(
                                "packet_unix_timestamp_ms",
                                int(
                                    time.time()
                                    * 1000
                                ),
                            )
                        )
                    )

                    if ALWAYS_AWAKE:
                        awake = True
                    else:
                        mmwave = cluster.get(
                            "mmwave",
                            {},
                        )
                        awake = bool(
                            mmwave.get(
                                "presence",
                                False,
                            )
                        )

                    readings = (
                        readings_from_cluster(
                            cluster
                        )
                        if awake
                        else None
                    )

                    status, body = (
                        send_cluster_telemetry(
                            cluster_identifier=
                                server_config[
                                    "cluster_identifier"
                                ],

                            cluster_key=
                                server_config[
                                    "cluster_key"
                                ],

                            captured_at=
                                captured_at,

                            awake=
                                awake,

                            readings=
                                readings,
                        )
                    )

                    if status == 201:
                        total_sent += 1

                        print(
                            "[201]",
                            sim_id,
                            "->",
                            server_config[
                                "cluster_identifier"
                            ],
                            "sent=",
                            total_sent,
                        )

                        last_sent[
                            sim_id
                        ] = sim_time

                    else:
                        total_failed += 1

                        print(
                            "[FAILED]",
                            sim_id,
                            "status=",
                            status,
                            "response=",
                            body,
                        )

            time.sleep(
                POLL_INTERVAL_S
            )

    except KeyboardInterrupt:
        print()
        print(
            "Stopped by user."
        )

    finally:
        follower.close()

        print(
            "Telemetry summary:",
            {
                "sent":
                    total_sent,
                "failed":
                    total_failed,
            },
        )


if __name__ == "__main__":
    main()
