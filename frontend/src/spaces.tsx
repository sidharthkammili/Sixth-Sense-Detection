import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Upload } from 'lucide-react';
import type { Building, Room } from '@ssd/contracts';
import { ImageMimeTypeSchema } from '@ssd/contracts';
import type { Api } from './api';
import { useRemote } from './remote';
import { BuildingPlan } from './plan';
import { DeleteAction } from './delete-action';
import { Feedback, Field, Notice, NumberField, Panel, displayNumber, numberField, stringField, useAction } from './ui';

function BuildingSettings({ api, building, onBuilding }: {
  api: Api; building: Building; onBuilding: (building: Building) => void;
}) {
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    void action.run(async () => {
      const width = numberField(formData, 'width', 'Width');
      const length = numberField(formData, 'length', 'Length');
      if (width <= 0 || length <= 0) throw new Error('Enter a positive building width and length.');
      const name = stringField(formData, 'name');
      if (!name) throw new Error('Enter a building name.');
      const { building: savedBuilding } = await api.saveBuilding(building.id, { name, width, length });
      onBuilding(savedBuilding);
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

function RoomEditor({ api, building, room, onSaved, onDeleted }: {
  api: Api; building: Building; room?: Room; onSaved: (id: string) => void; onDeleted: (id: string) => void;
}) {
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    void action.run(async () => {
      const roomFields = {
        name: stringField(formData, 'name'),
        x: numberField(formData, 'x', 'X offset'),
        y: numberField(formData, 'y', 'Y offset'),
        width: numberField(formData, 'width', 'Width'),
        length: numberField(formData, 'length', 'Length'),
        height: numberField(formData, 'height', 'Height'),
        capacity: numberField(formData, 'capacity', 'Capacity'),
        restricted: formData.has('restricted'),
      };
      if (roomFields.width <= 0 || roomFields.length <= 0 || roomFields.height <= 0) throw new Error('Room width, length and height must be positive.');
      if (room) {
        await api.saveRoom(room.id, roomFields);
        onSaved(room.id);
        return;
      }
      const { room: createdRoom } = await api.createRoom({ ...roomFields, building_id: building.id });
      onSaved(createdRoom.id);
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
    {room && <DeleteAction kind="room" name={room.name} disabled={action.busy}
      onDelete={() => api.deleteRoom(room.id)} onDeleted={() => onDeleted(room.id)} />}
  </form>;
}

function FloorPlanImage({ api, building, onBuilding }: { api: Api; building: Building; onBuilding: (value: Building) => void }) {
  const loadFloorPlan = useCallback((signal: AbortSignal) => building.plan_type
    ? api.floorPlan(building.id, signal) : Promise.resolve(null), [api, building.id, building.plan_type]);
  const { data: floorPlanBlob, error, reload } = useRemote(loadFloorPlan);
  const action = useAction();

  const attachPreview = useCallback((node: HTMLImageElement | null) => {
    if (!node || !floorPlanBlob) return;
    const url = URL.createObjectURL(floorPlanBlob);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [floorPlanBlob]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('plan');
    void action.run(async () => {
      if (!(file instanceof File) || !file.size) throw new Error('Choose a PNG or JPEG floor plan.');
      const type = ImageMimeTypeSchema.safeParse(file.type);
      if (!type.success || file.size > 5_000_000) throw new Error('Choose a PNG or JPEG no larger than 5 MB.');
      const base64Image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => {
          // The upload endpoint expects the base64 bytes without the data URL header.
          const encodedBytes = typeof reader.result === 'string' ? reader.result.split(',')[1] : '';
          if (encodedBytes) resolve(encodedBytes);
          else reject(new Error('The image could not be read.'));
        });
        reader.addEventListener('error', () => reject(new Error('The image could not be read.')));
        reader.readAsDataURL(file);
      });
      await api.uploadPlan({ building_id: building.id, type: type.data, data: base64Image });
      onBuilding({ ...building, plan_type: type.data });
      reload();
      form.reset();
    }, 'Floor-plan image uploaded.');
  }

  return <Panel title="Floor-plan image" detail="Reference image for this building.">
    {error && <Notice kind="error" retry={reload}>{error}</Notice>}
    {floorPlanBlob && <img ref={attachPreview} className="reference-image" alt="Uploaded building floor plan" />}
    {floorPlanBlob === null && <p className="empty">No reference image uploaded.</p>}
    {building.plan_type && floorPlanBlob === undefined && !error && <Notice>Loading the reference image…</Notice>}
    <form className="form-stack mt-4" onSubmit={submit}>
      <Field label="PNG or JPEG · up to 5 MB"><input name="plan" type="file" accept="image/png,image/jpeg" required /></Field>
      <Feedback action={action} />
      <button className="button button-secondary self-start" disabled={action.busy}><Upload size={16} /> {action.busy ? 'Uploading…' : 'Upload image'}</button>
    </form>
  </Panel>;
}

export function Spaces({ api, building, onBuilding }: { api: Api; building: Building; onBuilding: (value: Building) => void }) {
  const loadRooms = useCallback((signal: AbortSignal) => api.rooms(building.id, signal), [api, building.id]);
  const { data: roomResponse, error, reload } = useRemote(loadRooms);
  const [selectedRoomId, setSelectedRoomId] = useState<string>();
  const [deletedRoomIds, setDeletedRoomIds] = useState<string[]>([]);
  const [reloadAfterDelete, setReloadAfterDelete] = useState(false);
  const rooms = roomResponse?.rooms.filter(room => !deletedRoomIds.includes(room.id)) ?? [];
  const selectedRoom = rooms.find(room => room.id === selectedRoomId);

  function handleRoomDeleted(id: string) {
    setDeletedRoomIds(previous => [...previous, id]);
    setSelectedRoomId(undefined);
    setReloadAfterDelete(true);
    reload();
  }

  return <div className="page-stack">
    <div className="split-layout">
      <Panel title="Building layout" detail={`${displayNumber(building.width)} m wide · ${displayNumber(building.length)} m long`}>
        <BuildingPlan building={building} rooms={rooms} selectedRoomId={selectedRoomId} />
        {error && <Notice kind="error" retry={reload}>
          {reloadAfterDelete && 'Room deleted, but the room list could not refresh. '}{error}
        </Notice>}
        {!roomResponse && !error && <Notice>Loading rooms…</Notice>}
        {roomResponse && (rooms.length ? <div className="room-selector" aria-label="Select a room">
          {rooms.map(item => <button key={item.id} className="button button-secondary" type="button"
            aria-pressed={item.id === selectedRoomId} onClick={() => setSelectedRoomId(item.id)}>{item.name}</button>)}
        </div> : <p className="empty">No rooms configured. Create a room to add it to the plan.</p>)}
      </Panel>
      <Panel title={selectedRoom ? 'Edit room' : 'New room'} detail="Room coordinates are offsets from the building center. All rooms share one floor level."
        action={selectedRoom && <button className="button button-secondary" onClick={() => setSelectedRoomId(undefined)}><Plus size={16} /> New room</button>}>
        {roomResponse && (selectedRoomId === undefined || selectedRoom)
          ? <RoomEditor key={selectedRoomId ?? 'new'} api={api} building={building} room={selectedRoom}
            onDeleted={handleRoomDeleted} onSaved={id => {
              setSelectedRoomId(id);
              setReloadAfterDelete(false);
              reload();
            }} />
          : <p className="empty">Room configuration will appear when the room list loads.</p>}
      </Panel>
    </div>
    <div className="split-layout">
      <BuildingSettings api={api} building={building} onBuilding={onBuilding} />
      <FloorPlanImage api={api} building={building} onBuilding={onBuilding} />
    </div>
  </div>;
}
