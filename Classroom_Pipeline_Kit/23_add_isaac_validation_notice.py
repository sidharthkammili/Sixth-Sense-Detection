"""Add a transparent Isaac Sim validation notice to the existing frontend.
Runs in VS Code Git Bash. Idempotent; preserves room geometry rendering changes.
"""
from pathlib import Path
import shutil

path = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'public' / 'app.mjs'
source = path.read_text(encoding='utf-8')
marker = "function sourceNotice() {"
if marker not in source:
    raise RuntimeError(f"Could not find sourceNotice() in {path}; no changes made")
notice = """  if (state.source === 'isaacsim') return `<div class="info-strip">${icon('info')}Isaac Sim validation feed: counts may be exact simulated ground truth or synthetic sensor-ID fusion, controlled by DASHBOARD_COUNT_MODE in 20_stream_to_server.py. Compare both values in the separate diagnostics page; neither is a validated physical sensor count.</div>`;
"""
if 'Isaac Sim validation feed: counts may be' in source:
    print('Notice already installed:', path)
else:
    # Insert after offline handling, before the demo-source return.
    start = source.index(marker)
    next_fn = source.find('\nfunction ', start + len(marker))
    segment = source[start: next_fn if next_fn != -1 else len(source)]
    old_line = "  return state.source === 'demo' ?"
    if old_line not in segment:
        raise RuntimeError('Unexpected sourceNotice() implementation; no changes made')
    backup = path.with_suffix('.mjs.before_isaac_validation.bak')
    if not backup.exists():
        shutil.copy2(path, backup)
    segment = segment.replace(old_line, notice + old_line, 1)
    source = source[:start] + segment + source[next_fn if next_fn != -1 else len(source):]
    path.write_text(source, encoding='utf-8')
    print('Added notice:', path)
    print('Backup:', backup)
