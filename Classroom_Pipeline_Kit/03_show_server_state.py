import settings
from common import active_server_url, login, require_http

BASE=active_server_url()
s=login(BASE)
b=require_http(s.get(BASE+'/api/buildings',timeout=settings.HTTP_TIMEOUT_S),(200,),'GET buildings')['buildings']
print('SERVER',BASE)
for building in b:
    print('\nBUILDING',building)
    rooms=require_http(s.get(BASE+'/api/rooms',params={'building_id':building['id']},timeout=settings.HTTP_TIMEOUT_S),(200,),'GET rooms')['rooms']
    clusters=require_http(s.get(BASE+'/api/clusters',params={'building_id':building['id']},timeout=settings.HTTP_TIMEOUT_S),(200,),'GET clusters')['clusters']
    for r in rooms: print(' ROOM',r['name'], 'id=',r['id'],'center=',(r['x'],r['y']),'size=',(r['width'],r['length'],r['height']),'restricted=',r['restricted'])
    for c in clusters: print(' CLUSTER',c['cluster_identifier'],'room_id=',c['room_id'],'sensors=',[(x['type'],x['x'],x['y'],x['z']) for x in c['sensors']])
