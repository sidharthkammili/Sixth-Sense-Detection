"""Run INSIDE Isaac Sim Script Editor to stop EVERY old classroom exporter.
This does not stop the Sixth Sense backend or overwrite the saved classroom USD.
"""
import gc
import builtins
import asyncio

stopped = 0
for obj in gc.get_objects():
    if type(obj).__name__ in {'ClassroomExporter', 'NavMeshClassroomExporter', 'YAMLNavMeshExporter'}:
        try:
            obj.stop()
            stopped += 1
        except Exception as exc:
            print('[STOP] Could not stop an exporter:', exc)
print('[STOP] Requested stop for', stopped, 'exporter(s)')
# This script must run within Isaac Sim, never via `py` in Git Bash.

# Session-only actors can remain visible after an exporter stops.
# Remove ONLY the known classroom runtime roots, never /World/Characters.
async def _cleanup_runtime_people():
    import omni.kit.app
    import omni.usd
    from pxr import Usd
    app = omni.kit.app.get_app()
    await app.next_update_async()
    stage = omni.usd.get_context().get_stage()
    if stage is None:
        return
    old_target = stage.GetEditTarget()
    try:
        stage.SetEditTarget(Usd.EditTarget(stage.GetSessionLayer()))
        roots = []
        world = stage.GetPrimAtPath('/World')
        if world.IsValid():
            roots = [str(p.GetPath()) for p in world.GetChildren()
                     if p.GetName().startswith('ClassroomRuntimePeople_')]
        for root in roots:
            stage.RemovePrim(root)
            print('[STOP] Cleared session runtime root:', root)
    finally:
        stage.SetEditTarget(old_target)

asyncio.ensure_future(_cleanup_runtime_people())
