"""
RUN INSIDE ISAAC SIM SCRIPT EDITOR.

Read-only scene capture. It does not delete/move/save any USD prim.
Captures:
- room measurement volumes NavMeshVolume and NavMeshVolume_01
- confirms NavMeshVolume_02 exists as the actual NavMesh
- all sensor clusters and their sensor world poses
Writes scene_geometry.json directly into Classroom_Pipeline_Kit.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import omni.usd
from pxr import Gf, Usd, UsdGeom

# Change only if you place the kit somewhere else.
KIT_DIR = Path(r"D:/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit")
OUT = KIT_DIR / "scene_geometry.json"

ROOM_MEASUREMENTS = [
    ("Classroom_A", "/World/NavMesh/NavMeshVolume", False),
    ("Classroom_B_Restricted", "/World/NavMesh/NavMeshVolume_01", True),
]
ACTUAL_NAVMESH = "/World/NavMesh/NavMeshVolume_02"
SENSORS_ROOT = "/World/Sensors"


def world_matrix(prim):
    return UsdGeom.Xformable(prim).ComputeLocalToWorldTransform(Usd.TimeCode.Default())


def world_position(prim):
    t = world_matrix(prim).ExtractTranslation()
    return [float(t[0]), float(t[1]), float(t[2])]


def world_bbox(prim):
    cache = UsdGeom.BBoxCache(
        Usd.TimeCode.Default(),
        [UsdGeom.Tokens.default_, UsdGeom.Tokens.render, UsdGeom.Tokens.proxy],
        useExtentsHint=True,
    )
    try:
        aligned = cache.ComputeWorldBound(prim).ComputeAlignedBox()
        mn, mx = aligned.GetMin(), aligned.GetMax()
        size = [float(mx[i]-mn[i]) for i in range(3)]
        if size[0] > 0.01 and size[1] > 0.01:
            return {
                "min_world_m": [float(mn[0]), float(mn[1]), float(mn[2])],
                "max_world_m": [float(mx[0]), float(mx[1]), float(mx[2])],
                "center_world_m": [float((mn[i]+mx[i])/2) for i in range(3)],
                "size_m": size,
                "method": "world_bbox",
            }
    except Exception:
        pass
    # NavMeshVolume fallback: use world transform basis lengths as dimensions.
    m = world_matrix(prim)
    c = m.ExtractTranslation()
    o = m.Transform(Gf.Vec3d(0,0,0))
    px = m.Transform(Gf.Vec3d(1,0,0)); py = m.Transform(Gf.Vec3d(0,1,0)); pz = m.Transform(Gf.Vec3d(0,0,1))
    size = [(px-o).GetLength(), (py-o).GetLength(), (pz-o).GetLength()]
    return {
        "center_world_m": [float(c[0]), float(c[1]), float(c[2])],
        "size_m": [float(v) for v in size],
        "min_world_m": [float(c[i]-size[i]/2) for i in range(3)],
        "max_world_m": [float(c[i]+size[i]/2) for i in range(3)],
        "method": "transform_basis",
    }


def camera_forward(prim):
    m = world_matrix(prim)
    p = m.ExtractTranslation()
    q = m.Transform(Gf.Vec3d(0,0,-1))
    v = Gf.Vec3d(q[0]-p[0], q[1]-p[1], q[2]-p[2])
    if v.GetLength() > 1e-9: v.Normalize()
    return [float(v[0]), float(v[1]), float(v[2])]


def yaw_pitch_from_forward(v):
    x,y,z = v
    yaw = math.degrees(math.atan2(x, y)) % 360.0
    horizontal = max(1e-9, math.hypot(x,y))
    pitch = math.degrees(math.atan2(z, horizontal)) % 360.0
    return yaw, pitch


def sensor_type(name):
    s = name.lower()
    if "mlx" in s or "thermal" in s: return "thermal"
    if "husky" in s: return "husky"
    if "c4001" in s or "mmwave" in s or "radar" in s: return "mmwave"
    return None


stage = omni.usd.get_context().get_stage()
if stage is None: raise RuntimeError("No USD stage open.")

rooms = []
for key, path, restricted in ROOM_MEASUREMENTS:
    prim = stage.GetPrimAtPath(path)
    if not prim.IsValid(): raise RuntimeError(f"Missing measurement prim: {path}")
    box = world_bbox(prim)
    rooms.append({"room_key": key, "measurement_prim": path, "restricted": restricted, **box})

clusters = []
root = stage.GetPrimAtPath(SENSORS_ROOT)
if not root.IsValid(): raise RuntimeError(f"Missing sensors root: {SENSORS_ROOT}")
for i, cluster in enumerate(sorted(root.GetChildren(), key=lambda p: p.GetName()), start=1):
    sensors = []
    for child in cluster.GetChildren():
        typ = sensor_type(child.GetName())
        if not typ: continue
        pos = world_position(child)
        fwd = camera_forward(child)
        yaw, pitch = yaw_pitch_from_forward(fwd)
        sensors.append({
            "type": typ,
            "prim_path": str(child.GetPath()),
            "world_xyz": pos,
            "forward_world": fwd,
            "yaw_deg": yaw,
            "pitch_deg": pitch,
        })
    if sensors:
        center = [sum(s["world_xyz"][j] for s in sensors)/len(sensors) for j in range(3)]
        clusters.append({
            "cluster_id": f"CLASSROOM_NODE_{i:02d}",
            "source_prim": str(cluster.GetPath()),
            "world_xyz": center,
            "sensors": sensors,
        })

result = {
    "building_world_origin_m": [0.0,0.0,0.0],
    "actual_navmesh_prim": ACTUAL_NAVMESH,
    "actual_navmesh_exists": stage.GetPrimAtPath(ACTUAL_NAVMESH).IsValid(),
    "rooms": rooms,
    "clusters": clusters,
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(result, indent=2), encoding="utf-8")
print("="*88)
print("SCENE GEOMETRY CAPTURED ->", OUT)
print("Building origin: (0,0,0)")
for r in rooms: print(r["room_key"], "center=", [round(v,4) for v in r["center_world_m"]], "size=", [round(v,4) for v in r["size_m"]], "via", r["method"])
print("Actual NavMesh _02 exists:", result["actual_navmesh_exists"])
for c in clusters: print(c["cluster_id"], "world=", [round(v,3) for v in c["world_xyz"]], "sensors=", [s["type"] for s in c["sensors"]])
print("No scene prims were modified or saved.")
print("="*88)
