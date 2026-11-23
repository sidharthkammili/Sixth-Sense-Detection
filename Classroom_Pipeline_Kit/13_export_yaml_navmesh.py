"""Six-person, NavMesh-path-following classroom exporter.

RUN THIS FILE IN ISAAC SIM SCRIPT EDITOR (NOT Git Bash).
Edit the embedded YAML below to configure each person's speed, pause, and room.
Uses your existing navmesh_export.py + isaac_export_common.py in the SAME kit folder.
People and their USD geometry live in the session layer; never save these into Classroom.usda.
No automatic NavMesh baking. This is a synthetic sensor emulator, not physical calibration.
"""
from __future__ import annotations

import importlib
import json
import math
import random
import sys
import time
from pathlib import Path

KIT_DIR = Path(r"D:/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit")
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))
importlib.invalidate_caches()

try:
    import yaml
except ImportError:
    yaml = None


def load_yaml_embedded(source):
    if yaml is not None:
        return yaml.safe_load(source)
    # Built-in fallback for the simple subset used in SCENARIO_YAML.
    # Does not accept arbitrary YAML tags or nested structures.
    import ast
    result = {"people": []}
    for raw in source.splitlines():
        line = raw.strip()
        if not line or line.startswith('#') or line == 'people:':
            continue
        new_person = line.startswith('- ')
        if new_person:
            result['people'].append({})
            line = line[2:]
        if ':' not in line:
            raise ValueError(f"Unsupported YAML syntax: {raw}")
        key, value = (t.strip() for t in line.split(':', 1))
        if not value:
            raise ValueError(f"Missing YAML value at {key}")
        if value.startswith('['):
            value = ast.literal_eval(value)
        elif key in {'seed', 'id'}:
            value = int(value)
        elif key == 'speed_mps':
            value = float(value)
        if key == 'seed':
            result['seed'] = value
        elif result['people']:
            result['people'][-1][key] = value
        else:
            raise ValueError(f"Unexpected top-level key: {key}")
    print('[YAML] Using built-in small YAML parser (PyYAML not installed)')
    return result

import builtins
import gc
import settings
from navmesh_export import NavMeshClassroomExporter, NavWalker, _inside_room
from isaac_export_common import ClassroomExporter

# -----------------------------------------------------------------------
# EDIT THIS YAML IN THIS FILE. No external YAML file is needed.
# The room names must match scene_geometry.json exactly.
# 4 people in Classroom_A, 2 people in Classroom_B_Restricted.
# Speed is physical meters/second; pause is a random time between routes.
# -----------------------------------------------------------------------
SCENARIO_YAML = r"""
seed: 20261123
people:
  - id: 0
    room: Classroom_A
    movement: wander
    speed_mps: 0.82
    pause_s: [0.20, 0.80]
  - id: 1
    room: Classroom_A
    movement: wander
    speed_mps: 0.95
    pause_s: [0.10, 0.60]
  - id: 2
    room: Classroom_A
    movement: wander
    speed_mps: 0.72
    pause_s: [0.25, 1.00]
  - id: 3
    room: Classroom_A
    movement: wander
    speed_mps: 1.00
    pause_s: [0.10, 0.70]
  - id: 4
    room: Classroom_B_Restricted
    movement: wander
    speed_mps: 0.77
    pause_s: [0.15, 0.70]
  - id: 5
    room: Classroom_B_Restricted
    movement: wander
    speed_mps: 0.90
    pause_s: [0.30, 0.90]
"""


def parse_scenario(source):
    obj = load_yaml_embedded(source)
    if not isinstance(obj, dict) or not isinstance(obj.get("people"), list):
        raise ValueError("YAML must contain a people list")
    people = obj["people"]
    if len(people) != 6:
        raise ValueError("For this verification scenario, define exactly six people")
    ids = [p["id"] for p in people]
    if len(set(ids)) != len(ids) or sorted(ids) != list(range(6)):
        raise ValueError("People IDs must be the distinct integers 0..5")
    counts = {"Classroom_A": 0, "Classroom_B_Restricted": 0}
    for p in people:
        room = p.get("room")
        if room not in counts:
            raise ValueError(f"Unexpected room: {room!r}")
        counts[room] += 1
        if p.get("movement") != "wander":
            raise ValueError("Only NavMesh wander movement is supported")
        if not 0.1 <= float(p.get("speed_mps", 0)) <= 2.0:
            raise ValueError(f"Invalid speed_mps for person {p['id']}")
        pause = p.get("pause_s")
        if (not isinstance(pause, list) or len(pause) != 2 or
                not 0 <= float(pause[0]) <= float(pause[1]) <= 60):
            raise ValueError(f"Invalid pause_s for person {p['id']}")
    if counts != {"Classroom_A": 4, "Classroom_B_Restricted": 2}:
        raise ValueError(f"Expected four people in A and two in B, got {counts}")
    return obj


class ScenarioWalker(NavWalker):
    """Respect NavMesh paths but set walking pace and idle periods from YAML."""
    def __init__(self, index, prim, room, rng, cfg, mesh, others, instruction):
        self.instruction = instruction
        self.pause_left_s = 0.0
        super().__init__(index, prim, room, rng, cfg, mesh, others)

    def _choose_route(self):
        result = super()._choose_route()
        if result:
            self.speed = float(self.instruction["speed_mps"])
        return result

    def update(self, dt):
        if self.pause_left_s > 0:
            self.pause_left_s = max(0.0, self.pause_left_s - dt)
            self.vx = self.vy = 0.0
            return
        had_route = bool(self.waypoints)
        super().update(dt)
        if had_route and not self.waypoints:
            a, b = self.instruction["pause_s"]
            self.pause_left_s = self.rng.uniform(float(a), float(b))
            self.vx = self.vy = 0.0


class YAMLNavMeshExporter(NavMeshClassroomExporter):
    def __init__(self, cfg, scenario):
        self.scenario = scenario
        self.actor_room_keys = {}
        super().__init__(cfg, "yaml_navmesh")
        self.rng = random.Random(int(scenario.get("seed", 20261123)))

    def setup_people(self):
        for instruction in self.scenario["people"]:
            index = int(instruction["id"])
            key = instruction["room"]
            room = self.rooms[key]
            # Base function creates the visible proxy (not an animation asset).
            # Replace its temporary straight-line walker before any frame is written.
            ClassroomExporter.make_person(self, index, room)
            temp = self.walkers.pop()
            walker = ScenarioWalker(index, temp.prim, room, self.rng,
                                    self.cfg, self.navmesh, self.walkers, instruction)
            self.walkers.append(walker)
            self.actor_room_keys[f"CLASSROOM_PERSON_{index:02d}"] = key
        print("[YAML] Started 6 people: Classroom_A=4, Classroom_B_Restricted=2")
        print("[YAML] Root:", self.root, "(session-only)")

    def cluster_payload(self, cluster, people):
        # Physical sensor optics observe bodies, not the ground at their feet.
        # Use a nominal chest target +1.1 m above each NavMesh root.
        projected_people = []
        for p in people:
            q = dict(p)
            pos = p["world_xyz"]
            q["world_xyz"] = [pos[0], pos[1], pos[2] + 1.1]
            projected_people.append(q)
        result = super().cluster_payload(cluster, projected_people)
        for box in result.get("husky", {}).get("boxes", []):
            # Preserve original x/y/w/h/id for server compatibility;
            # also retain the preferred HuskyLens key names in the JSONL.
            box["xCenter"] = box["x"] + box["w"] // 2
            box["yCenter"] = box["y"] + box["h"] // 2
            box["width"] = box["w"]
            box["height"] = box["h"]
        return result

    @staticmethod
    def observed_ids(clusters):
        """Union of synthetic person IDs from all three sensor types.
        This is an IDEAL-ID fusion diagnostic, not a deployable anonymous tracker.
        """
        observed = set()
        for c in clusters:
            observed.update(t["person_id"] for t in
                            c.get("mmwave", {}).get("all_targets", [])
                            if t.get("person_id"))
            observed.update(f"CLASSROOM_PERSON_{int(b['id']):02d}" for b in
                            c.get("husky", {}).get("boxes", []) if "id" in b)
            observed.update(t["person_id"] for t in
                            c.get("thermal", {}).get("people_instances", [])
                            if t.get("person_id"))
        return sorted(observed)

    def write_frame(self):
        timestamp_ms = int(time.time() * 1000)
        people = [walker.record() for walker in self.walkers]
        assigned = {name: [] for name in self.rooms}
        for walker, person in zip(self.walkers, people):
            key = walker.room["room_key"]
            if not _inside_room(walker.room, person["world_xyz"], margin=-0.03):
                raise RuntimeError(
                    f"Person {person['person_id']} moved out of room {key}. "
                    "Check the baked NavMesh; refusing incorrect ground truth.")
            assigned[key].append(person)

        counts = {key: len(group) for key, group in assigned.items()}
        if counts.get("Classroom_A") != 4 or counts.get("Classroom_B_Restricted") != 2:
            raise RuntimeError(f"Invalid ground truth occupancy: {counts}")

        rows = []
        for key, room in self.rooms.items():
            # This is deliberate same-room isolation to avoid counting simulated
            # humans through a wall. It does NOT model detailed wall occlusion.
            room_people = assigned[key]
            clusters = [self.cluster_payload(c, room_people) for c in self.clusters
                        if self.nearest_room_key(c["world_xyz"]) == key]
            ids = self.observed_ids(clusters)
            center, size = room["center_world_m"], room["size_m"]
            origin = [center[i] - size[i] / 2 for i in range(3)]
            rows.append({
                "frame_id": self.frame,
                "global_frame_id": self.global_frame,
                "timestamp_ms": timestamp_ms,
                "packet_unix_timestamp_ms": timestamp_ms,
                "simulation_time_s": round(self.logical_time, 4),
                "episode": {"mode": "yaml_navmesh", "moving_people": 6,
                            "export_rate_hz": self.cfg.EXPORT_RATE_HZ},
                "room": {"room_id": key, "origin_world_x": origin[0],
                         "origin_world_y": origin[1], "center_world_x": center[0],
                         "center_world_y": center[1], "width_x": size[0],
                         "length_y": size[1], "height_z": size[2],
                         "restricted": bool(room.get("restricted", False))},
                "clusters": clusters,
                "sensor_estimate": {
                    "method": "synthetic_sensor_identity_fusion",
                    "occupancy_count": len(ids), "detected_person_ids": ids,
                    "missed_count": max(0, len(room_people) - len(ids)),
                },
                "ground_truth": {
                    "occupancy_count": len(room_people), "humans": room_people,
                    "environment_people_total": 6,
                },
            })
        with self.episode_path.open("a", encoding="utf-8") as fh:
            for row in rows:
                fh.write(json.dumps(row, separators=(",", ":")) + "\n")
            fh.flush()
        if self.frame % 10 == 0:
            summary = ", ".join(
                f"{r['room']['room_id']}:GT={r['ground_truth']['occupancy_count']} "
                f"sensor={r['sensor_estimate']['occupancy_count']}"
                for r in rows)
            print(f"[YAML] frame={self.frame:05d} {summary}")
        self.frame += 1
        self.global_frame += 1
        self.logical_time += 1 / self.cfg.EXPORT_RATE_HZ
        if self.frame >= int(self.cfg.EXPORT_RATE_HZ * self.cfg.EPISODE_SECONDS):
            self.next_episode()


scenario = parse_scenario(SCENARIO_YAML)
# Stop all previously started exporters in this Isaac Sim process (not Git Bash).
for exporter in gc.get_objects():
    if type(exporter).__name__ in {
        "ClassroomExporter", "NavMeshClassroomExporter", "YAMLNavMeshExporter"
    }:
        try:
            exporter.stop()
        except Exception:
            pass

# Remove ONLY the session-layer people roots from earlier classroom exporters.
# This prevents stale actors from visually doubling the scenario's population.
# No /World/Characters objects or saved scene geometry are modified.
import omni.usd
from pxr import Usd
stage = omni.usd.get_context().get_stage()
if stage is None:
    raise RuntimeError('Open D:/Capstone/Classroom.usda before running the exporter')
previous_target = stage.GetEditTarget()
try:
    stage.SetEditTarget(Usd.EditTarget(stage.GetSessionLayer()))
    world = stage.GetPrimAtPath('/World')
    roots = ([str(p.GetPath()) for p in world.GetChildren()
              if p.GetName().startswith('ClassroomRuntimePeople_')]
             if world.IsValid() else [])
    for root in roots:
        stage.RemovePrim(root)
        print('[YAML] Removed old session-only actor root:', root)
finally:
    stage.SetEditTarget(previous_target)

builtins.classroom_exporter = YAMLNavMeshExporter(settings, scenario).start()
print("[YAML] To stop: import builtins; builtins.classroom_exporter.stop()")
