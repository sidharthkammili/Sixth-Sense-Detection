import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Upload } from 'lucide-react';
import type { Building, Room } from '@ssd/contracts';
import { ImageMimeTypeSchema } from '@ssd/contracts';
import type { Api } from './api';
import { useRemote } from './remote';
import { Plan } from './plan';
import { Feedback, Field, Notice, NumberField, Panel, displayNumber, numberField, stringField, useAction } from './ui';

function BuildingSettings({ api, building, onBuilding }: {
  api: Api; building: Building; onBuilding: (building: Building) => void;
}) {
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void action.run(async () => {
      const width = numberField(data, 'width', 'Width');
      const length = numberField(data, 'length', 'Length');
      if (width <= 0 || length <= 0) throw new Error('Enter a positive building width and length.');
      const name = stringField(data, 'name');
      if (!name) throw new Error('Enter a building name.');
      const result = await api.saveBuilding(building.id, { name, width, length });
      onBuilding(result.building);
    }, 'Building settings saved.');
  }
  return <Panel title="Building settings" detail="Dimensions define the extent of the centered building plan.">
    <form onSubmit={submit} className="form-stack">
      <Field label="Building name"><input name="name" required maxLength={100} defaultValue={building.name} /></Field>
      <div className="fields-grid">
        <NumberField name="width" label="Width · x (m)" initial={building.width} min={0} />
        <NumberField name="length" label="Length · y (m)" initial={building.length} min={0} />
      </div>
      <Feedback action={action} />
      <button className="button button-primary self-start" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save building'}</button>
    </form>
  </Panel>;
}

function RoomEditor({ api, building, room, onSaved }: {
  api: Api; building: Building; room?: Room; onSaved: (id: string) => void;
}) {
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void action.run(async () => {
      const values = {
        name: stringField(data, 'name'),
        x: numberField(data, 'x', 'X offset'),
        y: numberField(data, 'y', 'Y offset'),
        width: numberField(data, 'width', 'Width'),
        length: numberField(data, 'length', 'Length'),
        height: numberField(data, 'height', 'Height'),
        capacity: numberField(data, 'capacity', 'Capacity'),
        restricted: data.has('restricted'),
      };
      if (values.width <= 0 || values.length <= 0 || values.height <= 0) throw new Error('Room width, length and height must be positive.');
      if (room) {
        await api.saveRoom(room.id, values);
        onSaved(room.id);
      } else {
        const result = await api.createRoom({ ...values, building_id: building.id });
        onSaved(result.room.id);
      }
    }, room ? 'Room changes saved.' : '');
  }

  return <form className="form-stack" onSubmit={submit}>
    <Field label="Room name"><input name="name" required maxLength={100} defaultValue={room?.name} /></Field>
    <div className="fields-grid">
      <NumberField name="x" label="Center x offset (m)" initial={room?.x ?? 0} />
      <NumberField name="y" label="Center y offset (m)" initial={room?.y ?? 0} />
      <NumberField name="width" label="Width · x (m)" initial={room?.width} min={0} />
      <NumberField name="length" label="Length · y (m)" initial={room?.length} min={0} />
      <NumberField name="height" label="Floor-to-ceiling height (m)" initial={room?.height} min={0} />
      <Field label="Capacity (people)"><input name="capacity" type="number" required min={1} max={100000} defaultValue={room?.capacity ?? 1} /></Field>
    </div>
    <label className="check-row"><input type="checkbox" name="restricted" defaultChecked={room?.restricted} />
      <span><strong>Restricted room</strong><small>Occupancy detections can generate a room alert.</small></span></label>
    <Feedback action={action} />
    <button className="button button-primary self-start" disabled={action.busy}>{action.busy ? 'Saving…' : room ? 'Save room' : 'Create room'}</button>
  </form>;
}

function PlanImage({ api, building, onBuilding }: { api: Api; building: Building; onBuilding: (value: Building) => void }) {
  const load = useCallback((signal: AbortSignal) => building.plan_type
    ? api.floorPlan(building.id, signal) : Promise.resolve(null), [api, building.id, building.plan_type]);
  const { data, error, reload } = useRemote(load);
  const action = useAction();

  const setImage = useCallback((node: HTMLImageElement | null) => {
    if (!node || !data) return;
    const url = URL.createObjectURL(data);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [data]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('plan');
    void action.run(async () => {
      if (!(file instanceof File) || !file.size) throw new Error('Choose a PNG or JPEG floor plan.');
      const type = ImageMimeTypeSchema.safeParse(file.type);
      if (!type.success || file.size > 5_000_000) throw new Error('Choose a PNG or JPEG no larger than 5 MB.');
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => {
          const payload = typeof reader.result === 'string' ? reader.result.split(',')[1] : '';
          if (payload) resolve(payload);
          else reject(new Error('The image could not be read.'));
        });
        reader.addEventListener('error', () => reject(new Error('The image could not be read.')));
        reader.readAsDataURL(file);
      });
      await api.uploadPlan({ building_id: building.id, type: type.data, data: encoded });
      onBuilding({ ...building, plan_type: type.data });
      reload();
      form.reset();
    }, 'Floor-plan image uploaded.');
  }

  return <Panel title="Floor-plan image" detail="Reference image for this building.">
    {error && <Notice kind="error" retry={reload}>{error}</Notice>}
    {data && <img ref={setImage} className="reference-image" alt="Uploaded building floor plan" />}
    {data === null && <p className="empty">No reference image uploaded.</p>}
    {building.plan_type && data === undefined && !error && <Notice>Loading the reference image…</Notice>}
    <form className="form-stack mt-4" onSubmit={submit}>
      <Field label="PNG or JPEG · up to 5 MB"><input name="plan" type="file" accept="image/png,image/jpeg" required /></Field>
      <Feedback action={action} />
      <button className="button button-secondary self-start" disabled={action.busy}><Upload size={16} /> {action.busy ? 'Uploading…' : 'Upload image'}</button>
    </form>
  </Panel>;
}

export function Spaces({ api, building, onBuilding }: { api: Api; building: Building; onBuilding: (value: Building) => void }) {
  const load = useCallback((signal: AbortSignal) => api.rooms(building.id, signal), [api, building.id]);
  const { data, error, reload } = useRemote(load);
  const [selected, setSelected] = useState<string>();
  const rooms = data?.rooms ?? [];
  const room = rooms.find(item => item.id === selected);

  return <div className="page-stack">
    <div className="split-layout">
      <Panel title="Building layout" detail={`${displayNumber(building.width)} m wide · ${displayNumber(building.length)} m long`}>
        <Plan building={building} rooms={rooms} selected={selected} />
        {error && <Notice kind="error" retry={reload}>{error}</Notice>}
        {!data && !error && <Notice>Loading rooms…</Notice>}
        {data && (rooms.length ? <div className="room-selector" aria-label="Select a room">
          {rooms.map(item => <button key={item.id} className="button button-secondary" type="button"
            aria-pressed={item.id === selected} onClick={() => setSelected(item.id)}>{item.name}</button>)}
        </div> : <p className="empty">No rooms configured. Create a room to add it to the plan.</p>)}
      </Panel>
      <Panel title={room ? 'Edit room' : 'New room'} detail="Room coordinates are offsets from the building center. All rooms share one floor level."
        action={room && <button className="button button-secondary" onClick={() => setSelected(undefined)}><Plus size={16} /> New room</button>}>
        {data && (selected === undefined || room) ? <RoomEditor key={selected ?? 'new'} api={api} building={building} room={room} onSaved={id => {
          setSelected(id);
          reload();
        }} /> : <p className="empty">Room configuration will appear when the room list loads.</p>}
      </Panel>
    </div>
    <div className="split-layout">
      <BuildingSettings api={api} building={building} onBuilding={onBuilding} />
      <PlanImage api={api} building={building} onBuilding={onBuilding} />
    </div>
  </div>;
}
