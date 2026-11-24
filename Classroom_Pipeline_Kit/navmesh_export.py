"""NavMesh-following movement for the existing classroom thermal/Husky/mmWave exporter.

Run via 12_export_navmesh_walk.py inside the Isaac Sim Script Editor.
Uses the ALREADY baked NavMesh; does not trigger re-baking or modify saved USD.
NavMesh world coordinates are X/Y ground with Z vertical, matching this classroom.
"""
from __future__ import annotations

import math
import random

import carb
try:
    import omni.anim.navigation.core as nav
except Exception:
    nav = None

from isaac_export_common import ClassroomExporter, Walker, _clean_translate


def _xyz(point):
    return tuple(float(point[i]) for i in range(3))


def _inside_room(room, point, margin=0.15):
    center = room['center_world_m']
    size = room['size_m']
    return (abs(point[0] - center[0]) <= size[0] / 2 - margin and
            abs(point[1] - center[1]) <= size[1] / 2 - margin)


class NavWalker(Walker):
    """Moves only along paths returned by the baked NavMesh, scoped to a room."""
    def __init__(self, index, prim, room, rng, cfg, mesh, other_walkers):
        self.index, self.prim, self.room = index, prim, room
        self.rng, self.cfg, self.mesh = rng, cfg, mesh
        self.vx = self.vy = 0.0
        self.speed = rng.uniform(cfg.MIN_WALK_SPEED_MPS, cfg.MAX_WALK_SPEED_MPS)
        self.waypoints = []
        self.position = self._sample_point(other_walkers)
        _clean_translate(prim, self.position)
        if not self._choose_route():
            print(f'[NavMesh] person {index}: no initial in-room route; retrying later')

    def _sample_point(self, others=()):
        center, size = self.room['center_world_m'], self.room['size_m']
        margin = max(0.3, float(self.cfg.PEOPLE_ROOM_MARGIN_M))
        low_x, high_x = center[0] - size[0]/2 + margin, center[0] + size[0]/2 - margin
        low_y, high_y = center[1] - size[1]/2 + margin, center[1] + size[1]/2 - margin
        if low_x >= high_x or low_y >= high_y:
            raise RuntimeError(f'Room too small for walker: {self.room["room_key"]}')
        for _ in range(160):
            x = self.rng.uniform(low_x, high_x)
            y = self.rng.uniform(low_y, high_y)
            # Project to nearest WALKABLE surface instead of guessing an elevation.
            candidate, _island = self.mesh.query_closest_point(
                carb.Float3(float(x), float(y), float(center[2])))
            if candidate is None:
                continue
            xyz = _xyz(candidate)
            # Don't allow projection onto distant corridors or through walls.
            if math.hypot(xyz[0]-x, xyz[1]-y) > 0.55:
                continue
            if not _inside_room(self.room, xyz, margin=0.20):
                continue
            if any(math.dist(xyz[:2], p.position[:2]) < 0.8 for p in others):
                continue
            return xyz
        raise RuntimeError(
            f'Could not find a walkable point inside {self.room["room_key"]}. '
            'Check the existing baked NavMesh, collision geometry, and room volumes. '
            'No straight-line fallback will be used.')

    def _choose_route(self):
        for _ in range(45):
            try:
                target = self._sample_point()
                path = self.mesh.query_shortest_path(
                    start_pos=carb.Float3(*self.position),
                    end_pos=carb.Float3(*target),
                    straighten=True)
                if path is None:
                    continue
                pts = [_xyz(p) for p in path.get_points()]
                if len(pts) < 2 or math.dist(pts[0][:2], pts[-1][:2]) < 0.7:
                    continue
                # Reject paths that leave the room, even when the NavMesh connects corridors.
                if not all(_inside_room(self.room, p, margin=-0.05) for p in pts):
                    continue
                self.waypoints = pts[1:]
                self.speed = self.rng.uniform(
                    self.cfg.MIN_WALK_SPEED_MPS, self.cfg.MAX_WALK_SPEED_MPS)
                return True
            except RuntimeError:
                raise
            except Exception as e:
                print('[NavMesh] path query error:', e)
                break
        self.waypoints = []
        return False

    def update(self, dt):
        if not self.waypoints:
            self.vx = self.vy = 0.0
            self._choose_route()
            return
        old = self.position
        remaining = self.speed * max(0.0, float(dt))
        pos = old
        while remaining > 1.0e-8 and self.waypoints:
            target = self.waypoints[0]
            horizontal = math.hypot(target[0]-pos[0], target[1]-pos[1])
            if horizontal < 0.02:
                pos = target
                self.waypoints.pop(0)
                continue
            step = min(remaining, horizontal)
            t = step / horizontal
            pos = tuple(pos[i] + (target[i]-pos[i])*t for i in range(3))
            remaining -= step
            if step >= horizontal - 1e-7:
                self.waypoints.pop(0)
        self.position = pos
        self.vx = (pos[0]-old[0])/dt if dt > 0 else 0.0
        self.vy = (pos[1]-old[1])/dt if dt > 0 else 0.0
        # A person’s root is placed on the actual NavMesh elevation.
        _clean_translate(self.prim, pos)


class NavMeshClassroomExporter(ClassroomExporter):
    def __init__(self, cfg, mode):
        if nav is None:
            raise RuntimeError(
                'Isaac navigation extension is unavailable. Enable omni.anim.navigation.core '
                'in Extension Manager, then try again. No geometry will be moved.')
        try:
            interface = nav.acquire_interface()
            mesh = interface.get_navmesh()
        except Exception as e:
            raise RuntimeError(
                'Enable omni.anim.navigation.core in Isaac Sim, open the classroom stage, '
                'and bake the NavMesh once. Then retry.') from e
        if mesh is None:
            raise RuntimeError(
                'No baked NavMesh available from omni.anim.navigation.core. '
                'Bake the existing /World/NavMesh/NavMeshVolume_02 NavMesh once, '
                'then run this exporter. It will NOT re-bake automatically.')
        self.navmesh = mesh
        super().__init__(cfg, mode)

    def make_person(self, index, room, start=None):
        # Keep existing visible session-layer proxy creation and sensor semantics.
        super().make_person(index, room, start)
        original = self.walkers.pop()
        walker = NavWalker(index, original.prim, room, self.rng,
                           self.cfg, self.navmesh, self.walkers)
        self.walkers.append(walker)

    def stop(self):
        super().stop()
