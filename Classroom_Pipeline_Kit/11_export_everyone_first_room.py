"""RUN INSIDE ISAAC SCRIPT EDITOR. All 3 people stay and wander in Classroom_A."""
from pathlib import Path
import sys
KIT_DIR=Path(r"D:/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit")
if str(KIT_DIR) not in sys.path: sys.path.insert(0,str(KIT_DIR))
import settings
from isaac_export_common import ClassroomExporter
try:
    old=globals().get('classroom_exporter')
    if old: old.stop()
except Exception: pass
classroom_exporter=ClassroomExporter(settings,'first_room').start()
print('Stop with: classroom_exporter.stop()')
