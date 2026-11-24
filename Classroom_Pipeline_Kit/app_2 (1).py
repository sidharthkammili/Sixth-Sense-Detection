"""Raw classroom telemetry diagnostics server. Independent of the official Node dashboard."""
from __future__ import annotations
from datetime import datetime,timezone
from threading import Lock
import time

from fastapi import FastAPI
from fastapi.responses import HTMLResponse
import uvicorn

app=FastAPI(title="Classroom raw sensor diagnostics")
lock=Lock();states={}

@app.get("/api/health")
def health():return {"status":"ok"}

@app.post("/api/telemetry",status_code=201)
def telemetry(payload:dict):
    cid=str(payload.get("cluster_id",""))
    if not cid:return {"accepted":False}
    with lock:
        old=states.get(cid,{})
        states[cid]={"packet_count":old.get("packet_count",0)+1,"received_at":time.time(),"payload":payload}
    return {"accepted":True}

@app.get("/api/diagnostics")
def diag():
    now=time.time();out=[]
    with lock: items=list(states.items())
    for cid,state in sorted(items):
        out.append({"cluster_id":cid,"packet_count":state["packet_count"],"last_seen_ago_s":round(now-state["received_at"],2),"online":now-state["received_at"]<3.0,"payload":state["payload"]})
    return {"clusters":out,"updated_at":datetime.now(timezone.utc).isoformat()}

HTML = """<!doctype html><html><head><meta charset='utf-8'><title>Classroom Live Sensors</title><style>body{font-family:Arial;background:#111;color:#eee;margin:20px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}.card{background:#1d1d1d;border:1px solid #444;border-radius:10px;padding:14px}.ok{color:#6ee787}.bad{color:#ff7b72}table{width:100%;border-collapse:collapse}td{border-bottom:1px solid #333;padding:5px}pre{font-size:11px;white-space:pre-wrap}</style></head><body><h1>Classroom Live Sensor Diagnostics</h1><p>Raw packets from the streamer. Official building editor/dashboard remains on the Node server.</p><div id='summary'></div><div id='root' class='grid'></div><script>function n(x){x=Number(x);return Number.isFinite(x)?x.toFixed(2):'-'}async function go(){let d=await (await fetch('/api/diagnostics')).json(),cs=d.clusters||[];document.getElementById('summary').textContent='Clusters: '+cs.length+'  Packets: '+cs.reduce((a,c)=>a+c.packet_count,0);document.getElementById('root').innerHTML=cs.map(c=>{let r=c.payload.readings||{},m=r.mmwave||{},h=r.husky||{},t=r.thermal||{};return `<div class='card'><h2>${c.cluster_id}</h2><b class='${c.online?'ok':'bad'}'>${c.online?'ONLINE':'OFFLINE'}</b><p>packets=${c.packet_count} last=${c.last_seen_ago_s}s</p><table><tr><td>mmWave targets</td><td>${m.targets??0}</td></tr><tr><td>motion</td><td>${m.motion??false}</td></tr><tr><td>range</td><td>${n(m.range_m)} m</td></tr><tr><td>speed</td><td>${n(m.speed_mps)} m/s</td></tr><tr><td>Husky boxes</td><td>${h.count??0}</td></tr><tr><td>Thermal max</td><td>${n(Math.max(...(t.values||[0])))} °C</td></tr><tr><td>Simulation room</td><td>${c.payload.simulation_metadata?.room_key||'-'}</td></tr><tr><td>GROUND TRUTH</td><td>${c.payload.simulation_metadata?.ground_truth_count??'-'} people</td></tr><tr><td>Sensor identity fusion</td><td>${c.payload.simulation_metadata?.sensor_fusion_count??'-'} people</td></tr><tr><td>Dashboard method</td><td>${c.payload.occupancy_estimate?.method||'no new estimate this packet'}</td></tr></table><details><summary>raw</summary><pre>${JSON.stringify(c.payload,null,2)}</pre></details></div>`}).join('')||'<p>No packets yet.</p>'}go();setInterval(go,500)</script></body></html>"""

@app.get("/",response_class=HTMLResponse)
@app.get("/classroom",response_class=HTMLResponse)
def page():return HTMLResponse(HTML)

if __name__=="__main__":
    print("Raw diagnostics: http://127.0.0.1:8001/classroom")
    uvicorn.run(app,host="127.0.0.1",port=8001)
