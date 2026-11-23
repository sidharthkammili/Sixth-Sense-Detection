"""Follow the newest exporter JSONL and send every cluster to the selected server and optionally app_2."""
from __future__ import annotations
from datetime import datetime, timezone
from pathlib import Path
import json,time
import requests

import settings
from common import active_server_url, load_json

BASE=active_server_url(); STATE=load_json(settings.SERVER_STATE_JSON)
if not STATE: raise FileNotFoundError(f"Run 01_setup_workspace.py first: {settings.SERVER_STATE_JSON}")


def iso(ms): return datetime.fromtimestamp(int(ms)/1000,tz=timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
def newest():
    files=list(Path(settings.DATASET_DIR).glob('sim_episode_*.jsonl')); return max(files,key=lambda p:p.stat().st_mtime) if files else None

def thermal(x): return {'width':32,'height':24,'unit':'celsius','values':x.get('pixels_c',[24.0]*768)}
def husky(x): return {'count':len(x.get('boxes',[])),'boxes':[{k:int(b[k]) for k in ('x','y','w','h','id')} for b in x.get('boxes',[])]}
def mmwave(x): return {'motion':bool(x.get('motion',False)),'targets':int(x.get('targets',0)),'range_m':float(x.get('range_m',0.0)),'energy':int(x.get('energy',0)),'speed_mps':float(x.get('speed_mps',0.0))}

class Follower:
    def __init__(self):self.path=None;self.f=None;self.first=True
    def refresh(self):
        p=newest()
        if p is None or p==self.path:return False
        if self.f:self.f.close()
        self.path=p;self.f=p.open('r',encoding='utf-8')
        if self.first and not settings.REPLAY_CURRENT_EPISODE:self.f.seek(0,2);mode='new data only'
        else:mode='from beginning'
        self.first=False;print('Following:',p,mode);return True
    def rows(self):
        out=[]
        if not self.f:return out
        while True:
            pos=self.f.tell();line=self.f.readline()
            if not line:self.f.seek(pos);break
            try:out.append(json.loads(line))
            except json.JSONDecodeError:self.f.seek(pos);break
        return out

f=Follower();last={}
print('='*88);print('CLASSROOM STREAMER');print('Server:',BASE);print('app_2:',settings.APP2_URL if settings.SEND_TO_APP2 else 'disabled');print('='*88)
while True:
    if f.refresh():last.clear()
    for row in f.rows():
        frame=int(row.get('frame_id',0));captured=iso(row.get('timestamp_ms',int(time.time()*1000)))
        # One normalized *baseline* occupancy reading per ROOM per second.
        # Use MAX across observing clusters rather than SUM to avoid duplicate counting.
        # The JSONL ground_truth is deliberately NOT used as a sensor prediction.
        room_clusters = row.get('clusters', [])
        baseline_count = max((max(int(c.get('mmwave', {}).get('targets', 0)),
                                  int(c.get('husky', {}).get('count', 0)))
                              for c in room_clusters), default=0)
        dashboard_tick = frame % max(1, int(round(settings.EXPORT_RATE_HZ))) == 0
        for index, c in enumerate(room_clusters):
            cid=c['cluster_id'];prev=last.get(cid)
            if prev is not None and frame-prev<settings.SEND_EVERY_N_FRAMES:continue
            readings={'thermal':thermal(c.get('thermal',{})),'husky':husky(c.get('husky',{})),'mmwave':mmwave(c.get('mmwave',{}))}
            payload={'cluster_id':cid,'captured_at':captured,'awake':True,'readings':readings}
            if dashboard_tick and index == 0:
                payload['occupancy_estimate'] = {
                    'source': 'isaacsim',
                    'method': 'uncalibrated_sensor_baseline',
                    'count': baseline_count,
                }
            key=STATE['clusters'].get(cid,{}).get('telemetry_key',cid)
            try:
                r=requests.post(BASE+'/api/telemetry',headers={'x-cluster-key':key},json=payload,timeout=settings.HTTP_TIMEOUT_S)
                if 200<=r.status_code<300:
                    last[cid]=frame
                    print(f"[{r.status_code}] frame={frame:05d} {cid} targets={readings['mmwave']['targets']} motion={readings['mmwave']['motion']} range={readings['mmwave']['range_m']:.2f} speed={readings['mmwave']['speed_mps']:.2f} husky={readings['husky']['count']}")
                else:print('[SERVER]',r.status_code,cid,r.text[:300])
            except requests.RequestException as e:print('[SERVER ERROR]',cid,e)
            if settings.SEND_TO_APP2:
                try:
                    diagnostic = dict(payload)
                    diagnostic['simulation_ground_truth'] = row.get('ground_truth', {})
                    diagnostic['room'] = row.get('room', {})
                    requests.post(settings.APP2_URL.rstrip('/')+'/api/telemetry',json=diagnostic,timeout=1.5)
                except requests.RequestException:pass
    time.sleep(0.08)
