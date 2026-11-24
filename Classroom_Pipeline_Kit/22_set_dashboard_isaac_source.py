"""Safe one-time frontend selector repair, edits ONLY a file within this repository."""
from pathlib import Path
import shutil

repo = Path(__file__).resolve().parent.parent
app = repo / 'frontend' / 'src' / 'public' / 'app.mjs'
if not app.is_file():
    raise FileNotFoundError(f'Could not find {app}')
source = app.read_text(encoding='utf-8')
updated = source.replace("'isaac_sim'", "'isaacsim'")
updated = updated.replace("source: 'physical'", "source: 'isaacsim'", 1)
updated = updated.replace("if (!state.demoEnabled) state.source = 'physical';", "if (!state.demoEnabled) state.source = 'isaacsim';")
if updated == source:
    print('Frontend already configured for Isaac Sim; no changes needed.')
else:
    backup = app.with_suffix('.mjs.before_isaac_dashboard.bak')
    if not backup.exists():
        shutil.copy2(app, backup)
    app.write_text(updated, encoding='utf-8')
    print('Patched frontend:', app)
    print('Backup:', backup)
    print('Reload browser with Ctrl+Shift+R after restarting the backend.')
