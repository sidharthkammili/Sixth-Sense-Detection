"""RUN INSIDE ISAAC SCRIPT EDITOR. 2 walkers in Classroom_A, 1 in restricted room."""
from pathlib import Path
import importlib.util, sys
KIT_DIR=Path(r"D:/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit")
if str(KIT_DIR) not in sys.path: sys.path.insert(0,str(KIT_DIR))
import settings
from isaac_export_common import ClassroomExporter
try:
    old=globals().get('classroom_exporter')
    if old: old.stop()
except Exception: pass
classroom_exporter=ClassroomExporter(settings,'random').start()
print('Stop with: classroom_exporter.stop()')
