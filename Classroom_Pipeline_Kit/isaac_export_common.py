from __future__ import annotations

import asyncio
import json
import math
import random
import time
from pathlib import Path

import omni.kit.app
import omni.usd
from pxr import Gf, Sdf, Usd, UsdGeom

# Copy of configuration values needed inside Isaac. The normal Python settings.py
# file is loaded directly from the kit folder by the launcher exporter scripts.


def _set_attr(prim,name,type_name,value):
    a=prim.GetAttribute(name)
    if not a: a=prim.CreateAttribute(name,type_name,custom=True)
    a.Set(value)


def _color(prim,rgb):
    try: UsdGeom.Gprim(prim).CreateDisplayColorAttr([Gf.Vec3f(*map(float,rgb))])
    except Exception: pass


def _clean_translate(prim, xyz):
    x=UsdGeom.Xformable(prim); x.ClearXformOpOrder(); op=x.AddTranslateOp(precision=UsdGeom.XformOp.PrecisionDouble); op.Set(Gf.Vec3d(*map(float,xyz)))


def _world_pos(prim):
    t=UsdGeom.Xformable(prim).ComputeLocalToWorldTransform(Usd.TimeCode.Default()).ExtractTranslation(); return (float(t[0]),float(t[1]),float(t[2]))


def _semantic_person(prim):
    try:
        from pxr import UsdSemantics
        api=UsdSemantics.LabelsAPI.Apply(prim,'class'); api.CreateLabelsAttr().Set(['person']); return
    except Exception: pass
    try:
        from pxr import Semantics
        api=Semantics.SemanticsAPI.Apply(prim,'class'); api.CreateSemanticTypeAttr().Set('class'); api.CreateSemanticDataAttr().Set('person')
    except Exception: pass


def _capsule(stage,path,r,h,xyz,color):
    g=UsdGeom.Capsule.Define(stage,path); g.CreateRadiusAttr(r); g.CreateHeightAttr(h); p=g.GetPrim(); _clean_translate(p,xyz); _color(p,color); _semantic_person(p)


def _sphere(stage,path,r,xyz,color):
    g=UsdGeom.Sphere.Define(stage,path); g.CreateRadiusAttr(r); p=g.GetPrim(); _clean_translate(p,xyz); _color(p,color); _semantic_person(p)


def _cube(stage,path,size,xyz,color):
    g=UsdGeom.Cube.Define(stage,path); g.CreateSizeAttr(1.0); p=g.GetPrim(); x=UsdGeom.Xformable(p); x.ClearXformOpOrder(); x.AddTranslateOp().Set(Gf.Vec3d(*xyz)); x.AddScaleOp().Set(Gf.Vec3f(*size)); _color(p,color); _semantic_person(p)


def _sensor_world_pose(stage,path):
    prim=stage.GetPrimAtPath(path)
    if not prim.IsValid(): return None
    m=UsdGeom.Xformable(prim).ComputeLocalToWorldTransform(Usd.TimeCode.Default()); t=m.ExtractTranslation()
    inv=m.GetInverse()
    return prim,m,inv,(float(t[0]),float(t[1]),float(t[2]))


def _sensor_projection(stage,sensor_path,person_xyz,hfov,vfov,max_range):
    info=_sensor_world_pose(stage,sensor_path)
    if not info: return None
    prim,m,inv,sensor_xyz=info
    local=inv.Transform(Gf.Vec3d(*person_xyz))
    depth=-float(local[2]); lx=float(local[0]); ly=float(local[1])
    dist=math.sqrt(lx*lx+ly*ly+depth*depth)
    if depth <= 0 or dist > max_range: return None
    ha=math.degrees(math.atan2(lx,depth)); va=math.degrees(math.atan2(ly,depth))
    if abs(ha)>hfov/2 or abs(va)>vfov/2: return None
    return {'distance':dist,'ha':ha,'va':va,'depth':depth}


class Walker:
    def __init__(self,index,prim,room,rng,cfg,start=None):
        self.index=index; self.prim=prim; self.room=room; self.rng=rng; self.cfg=cfg; self.vx=self.vy=0.0
        if start is None: start=self.random_point()
        _clean_translate(prim,(start[0],start[1],cfg.PEOPLE_Z_WORLD_M))
        self.target=self.random_point(); self.speed=rng.uniform(cfg.MIN_WALK_SPEED_MPS,cfg.MAX_WALK_SPEED_MPS)
    def random_point(self):
        c=self.room['center_world_m']; s=self.room['size_m']; m=self.cfg.PEOPLE_ROOM_MARGIN_M
        return (self.rng.uniform(c[0]-s[0]/2+m,c[0]+s[0]/2-m), self.rng.uniform(c[1]-s[1]/2+m,c[1]+s[1]/2-m))
    def update(self,dt):
        x,y,z=_world_pos(self.prim); dx=self.target[0]-x; dy=self.target[1]-y; d=math.hypot(dx,dy)
        if d < 0.15:
            self.target=self.random_point(); self.speed=self.rng.uniform(self.cfg.MIN_WALK_SPEED_MPS,self.cfg.MAX_WALK_SPEED_MPS); dx=self.target[0]-x;dy=self.target[1]-y;d=math.hypot(dx,dy)
        if d < 1e-8: self.vx=self.vy=0; return
        ux,uy=dx/d,dy/d; step=min(d,self.speed*dt); self.vx=ux*self.speed;self.vy=uy*self.speed;_clean_translate(self.prim,(x+ux*step,y+uy*step,z))
    def record(self):
        x,y,z=_world_pos(self.prim); return {'person_id':f'CLASSROOM_PERSON_{self.index:02d}','world_xyz':[x,y,z],'vx':self.vx,'vy':self.vy,'speed_mps':math.hypot(self.vx,self.vy)}


class ClassroomExporter:
    def __init__(self,cfg,mode):
        self.cfg=cfg; self.mode=mode; self.stage=omni.usd.get_context().get_stage(); self.app=omni.kit.app.get_app(); self.rng=random.Random(cfg.RANDOM_SEED + (0 if mode=='random' else 1000)); self.stop_requested=False; self.task=None; self.frame=0;self.global_frame=0;self.logical_time=0.0;self.episode_path=None
        if self.stage is None: raise RuntimeError('No USD stage open.')
        data=json.loads(Path(cfg.SCENE_GEOMETRY_JSON).read_text(encoding='utf-8'))
        self.rooms={r['room_key']:r for r in data['rooms']}; self.clusters=data['clusters']
        self.session=self.stage.GetSessionLayer(); self.original_target=self.stage.GetEditTarget(); self.stage.SetEditTarget(Usd.EditTarget(self.session))
        n=1
        while self.stage.GetPrimAtPath(f'/World/ClassroomRuntimePeople_{mode}_{n:03d}').IsValid(): n+=1
        self.root=f'/World/ClassroomRuntimePeople_{mode}_{n:03d}'; UsdGeom.Xform.Define(self.stage,self.root)
        self.walkers=[]
    def make_person(self,index,room,start=None):
        path=f'{self.root}/Person_{index}'; p=UsdGeom.Xform.Define(self.stage,path).GetPrim(); _semantic_person(p); _set_attr(p,'capstone:person_id',Sdf.ValueTypeNames.String,f'CLASSROOM_PERSON_{index:02d}')
        colors=[(0.05,0.75,1.0),(1.0,0.3,0.1),(0.15,0.95,0.35)]; col=colors[index%3]
        _capsule(self.stage,path+'/Torso',0.22,0.9,(0,0,1.15),col);_sphere(self.stage,path+'/Head',0.16,(0,0,1.82),(0.78,0.60,0.46));_capsule(self.stage,path+'/LeftLeg',0.08,0.68,(-0.1,0,0.42),col);_capsule(self.stage,path+'/RightLeg',0.08,0.68,(0.1,0,0.42),col);_capsule(self.stage,path+'/LeftArm',0.06,0.58,(-0.24,0,1.18),col);_capsule(self.stage,path+'/RightArm',0.06,0.58,(0.24,0,1.18),col);_cube(self.stage,path+'/Backpack',(0.32,0.12,0.42),(0,-0.2,1.18),(0.05,0.05,0.07))
        w=Walker(index,p,room,self.rng,self.cfg,start=start); self.walkers.append(w)
    def setup_people(self):
        if self.mode=='random': keys=self.cfg.RANDOM_EXPORT_ROOM_ASSIGNMENTS
        else: keys=[self.cfg.FIRST_ROOM_EXPORT_ROOM]*3
        for i,key in enumerate(keys):
            room=self.rooms[key]; start=None
            if self.mode=='first_room':
                c=room['center_world_m']; offsets=[(-1.2,0),(0,0),(1.2,0.3)]; start=(c[0]+offsets[i][0],c[1]+offsets[i][1])
            self.make_person(i,room,start)
        print('[Exporter] runtime root:',self.root)
        for w in self.walkers: print(' ',w.record())
    def nearest_room_key(self,xyz):
        x,y,_=xyz; return min(self.rooms,key=lambda k:(x-self.rooms[k]['center_world_m'][0])**2+(y-self.rooms[k]['center_world_m'][1])**2)
    def sensor_paths(self,cluster): return {s['type']:s['prim_path'] for s in cluster['sensors']}
    def cluster_payload(self,cluster,people):
        paths=self.sensor_paths(cluster); mm_targets=[]; husky=[]; thermal_pixels=[24.0]*768; thermal_instances=[]
        for person in people:
            xyz=person['world_xyz']
            if 'mmwave' in paths:
                pr=_sensor_projection(self.stage,paths['mmwave'],xyz,100.0,80.0,20.0)
                if pr:
                    mm_targets.append({'person_id':person['person_id'],'range_m':round(pr['distance'],3),'speed_mps':round(person['speed_mps'],3)})
            if 'husky' in paths:
                pr=_sensor_projection(self.stage,paths['husky'],xyz,60.0,45.0,20.0)
                if pr:
                    cx=int(round(160 + (pr['ha']/30.0)*160)); cy=int(round(120 - (pr['va']/22.5)*120)); h=max(20,min(180,int(280/max(1.2,pr['distance'])))); w=max(12,int(h*0.42)); x=max(0,min(319,cx-w//2)); y=max(0,min(239,cy-h//2)); w=max(1,min(w,320-x)); h=max(1,min(h,240-y)); husky.append({'x':x,'y':y,'w':w,'h':h,'id':person['person_id'].split('_')[-1] and int(person['person_id'].split('_')[-1])})
            if 'thermal' in paths:
                pr=_sensor_projection(self.stage,paths['thermal'],xyz,110.0,75.0,15.0)
                if pr:
                    px=int(round(15.5 + (pr['ha']/55.0)*15.5)); py=int(round(11.5 - (pr['va']/37.5)*11.5)); thermal_instances.append({'person_id':person['person_id'],'x':px,'y':py,'range_m':round(pr['distance'],3)})
                    rad=max(1,min(3,int(4/max(1.5,pr['distance']))+1))
                    for yy in range(max(0,py-rad),min(24,py+rad+1)):
                        for xx in range(max(0,px-rad),min(32,px+rad+1)):
                            d=math.hypot(xx-px,yy-py); temp=33.0-max(0,d)*1.1; thermal_pixels[yy*32+xx]=max(thermal_pixels[yy*32+xx],temp)
        mm_targets.sort(key=lambda t:t['range_m']); nearest=mm_targets[0] if mm_targets else None; speed=max((t['speed_mps'] for t in mm_targets),default=0.0)
        mm={'presence':bool(mm_targets),'motion':speed>=0.1,'targets':len(mm_targets),'range_m':nearest['range_m'] if nearest else 0.0,'speed_mps':round(speed,3),'energy':int(min(0xffffffff,1000+len(mm_targets)*500 if mm_targets else 0)),'all_targets':mm_targets}
        th={'width':32,'height':24,'unit':'celsius','pixels_c':[round(v,2) for v in thermal_pixels],'person_pixel_count':sum(1 for v in thermal_pixels if v>26.0),'people_instances':thermal_instances}
        hu={'count':len(husky),'boxes':husky}
        return {'cluster_id':cluster['cluster_id'],'mmwave':mm,'husky':hu,'thermal':th}
    def next_episode(self):
        out=Path(self.cfg.DATASET_DIR);out.mkdir(parents=True,exist_ok=True); nums=[]
        for p in out.glob('sim_episode_*.jsonl'):
            try: nums.append(int(p.stem.split('_')[-1]))
            except: pass
        n=max(nums,default=0)+1; self.episode_path=out/f'sim_episode_{n:03d}.jsonl';self.frame=0;print('[Exporter] episode:',self.episode_path)
    def write_frame(self):
        ts=int(time.time()*1000); people=[w.record() for w in self.walkers]; rows=[]
        assigned={k:[] for k in self.rooms}
        for p in people: assigned[self.nearest_room_key(p['world_xyz'])].append(p)
        for key,room in self.rooms.items():
            clusters=[]
            for c in self.clusters:
                # cluster belongs to nearest room center from captured world position
                ck=self.nearest_room_key(c['world_xyz'])
                if ck==key: clusters.append(self.cluster_payload(c,people))
            center=room['center_world_m'];size=room['size_m']; origin=[center[0]-size[0]/2,center[1]-size[1]/2,center[2]-size[2]/2]
            rows.append({'frame_id':self.frame,'global_frame_id':self.global_frame,'timestamp_ms':ts,'simulation_time_s':round(self.logical_time,4),'episode':{'mode':self.mode,'moving_people':3,'export_rate_hz':self.cfg.EXPORT_RATE_HZ},'room':{'room_id':key,'origin_world_x':origin[0],'origin_world_y':origin[1],'center_world_x':center[0],'center_world_y':center[1],'width_x':size[0],'length_y':size[1],'height_z':size[2],'restricted':bool(room.get('restricted',False))},'clusters':clusters,'ground_truth':{'occupancy_count':len(assigned[key]),'humans':assigned[key],'environment_people_total':3}})
        with self.episode_path.open('a',encoding='utf-8') as f:
            for row in rows:f.write(json.dumps(row,separators=(',',':'))+'\n')
            f.flush()
        if self.frame%10==0: print(f'[Exporter] frame={self.frame:05d} people=',[(p['person_id'],round(p['world_xyz'][0],2),round(p['world_xyz'][1],2),round(p['speed_mps'],2)) for p in people])
        self.frame+=1;self.global_frame+=1;self.logical_time+=1/self.cfg.EXPORT_RATE_HZ
        if self.frame>=int(self.cfg.EXPORT_RATE_HZ*self.cfg.EPISODE_SECONDS): self.next_episode()
    async def run(self):
        self.setup_people();self.next_episode();dt=1/self.cfg.EXPORT_RATE_HZ;deadline=time.perf_counter()
        while not self.stop_requested:
            deadline+=dt
            for w in self.walkers:w.update(dt)
            self.write_frame()
            while not self.stop_requested and time.perf_counter()<deadline: await self.app.next_update_async()
            if time.perf_counter()-deadline>dt:deadline=time.perf_counter()
        print('[Exporter] stopped. Saved USD was never modified.')
    def start(self):self.task=asyncio.ensure_future(self.run());return self
    def stop(self):self.stop_requested=True;print('[Exporter] stop requested. Runtime people remain session-only.')
