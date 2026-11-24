"""Run INSIDE Isaac Sim Script Editor. Real NavMesh paths, 2 people A, 1 restricted."""
import sys
from pathlib import Path

KIT_DIR = Path(r'D:/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit')
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

# Prevent another exporter from running alongside this one, including old copies.
import gc
for instance in gc.get_objects():
    if type(instance).__name__ in {'ClassroomExporter', 'NavMeshClassroomExporter'}:
        try:
            instance.stop()
        except Exception:
            pass

import settings
from navmesh_export import NavMeshClassroomExporter

import builtins
builtins.classroom_exporter = NavMeshClassroomExporter(settings, 'random').start()
print('[NavMesh] Running. Stop with: import builtins; builtins.classroom_exporter.stop()')
