"""Delete only this kit's isolated local server database. The repo's data/ is untouched."""
from pathlib import Path
import shutil
import settings

path = settings.KIT_DIR / "local_data"
print("This will delete ONLY:", path)
answer = input("Type RESET to continue: ").strip()
if answer != "RESET":
    print("Cancelled.")
else:
    shutil.rmtree(path, ignore_errors=True)
    path.mkdir(parents=True, exist_ok=True)
    print("Local kit data reset. Start the local server again.")
