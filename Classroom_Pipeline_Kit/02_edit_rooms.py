"""
Edit ROOM_OVERRIDES, ROOM_MEASUREMENTS names/capacity/restricted flags, or the
captured scene geometry; then run this script. It updates building dimensions
and room geometry without recreating clusters.
"""
import settings
from common import active_server_url, building_dimensions, load_json, login, require_http, room_geometry_from_capture, save_json

BASE = active_server_url()


def main():
    capture = load_json(settings.SCENE_GEOMETRY_JSON)
    rooms = room_geometry_from_capture(capture)
    dims = building_dimensions(rooms)
    session = login(BASE)
    buildings = require_http(session.get(BASE+'/api/buildings', timeout=settings.HTTP_TIMEOUT_S),(200,), 'GET buildings')['buildings']
    building = next(b for b in buildings if b['name']==settings.BUILDING_NAME)
    require_http(session.patch(BASE+f"/api/buildings/{building['id']}", json={'width':dims['width'],'length':dims['length']}, timeout=settings.HTTP_TIMEOUT_S),(200,), 'PATCH building')
    existing = require_http(session.get(BASE+'/api/rooms', params={'building_id':building['id']}, timeout=settings.HTTP_TIMEOUT_S),(200,), 'GET rooms')['rooms']
    by_name = {r['name']:r for r in existing}
    for key,r in rooms.items():
        if r['name'] not in by_name:
            print('[skip missing room]', r['name'], '- use 01_setup_workspace.py to create it')
            continue
        payload = {k:r[k] for k in ['name','capacity','restricted','width','length','height']}
        payload.update({'x':r['server_x'],'y':r['server_y']})
        require_http(session.patch(BASE+f"/api/rooms/{by_name[r['name']]['id']}", json=payload, timeout=settings.HTTP_TIMEOUT_S),(200,),f"PATCH {r['name']}")
        print('[updated]',r['name'],payload)
    print('Room edit complete.')

if __name__=='__main__': main()
