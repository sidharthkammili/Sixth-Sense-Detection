import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Radar } from 'lucide-react';
import type { Building, Cluster, ClusterSensorConfig, Room, Sensor } from '@ssd/contracts';
import type { Api } from './api';
import { useRemote } from './remote';
import { Plan, sensorSpecs, sharedPose } from './plan';
import type { Pose } from './plan';
import { Feedback, Field, Notice, Panel, displayNumber, stringField, useAction } from './ui';

const sensorTypes = ['mmwave', 'thermal', 'husky'] as const satisfies readonly Sensor['type'][];
const dimensions: { key: keyof Pose; label: string; min?: number; max?: number }[] = [
  { key: 'x', label: 'Mount x offset (m)' },
  { key: 'y', label: 'Mount y offset (m)' },
  { key: 'z', label: 'Mounting height · z (m)' },
  { key: 'pitch', label: 'Pitch (°)', min: 0, max: 360 },
  { key: 'rotation', label: 'Yaw · rotation (°)', min: 0, max: 360 },
];

function readPose(values: Record<keyof Pose, string>): Pose | undefined {
  if (Object.values(values).some(value => !value.trim() || !Number.isFinite(Number(value)))) return;
  const pose = { x: Number(values.x), y: Number(values.y), z: Number(values.z),
    pitch: Number(values.pitch), rotation: Number(values.rotation) };
  if (pose.pitch < 0 || pose.pitch >= 360 || pose.rotation < 0 || pose.rotation >= 360) return;
  return pose;
}

function ClusterEditor({ api, building, rooms, cluster, onSaved }: {
  api: Api; building: Building; rooms: Room[]; cluster?: Cluster; onSaved: (id: string, credential?: string) => void;
}) {
  const savedPose = sharedPose(cluster);
  const [roomId, setRoomId] = useState(cluster?.room_id ?? rooms[0]?.id ?? '');
  const [roster, setRoster] = useState<Sensor['type'][]>(cluster?.sensors.map(sensor => sensor.type) ?? []);
  const [preserveRoster, setPreserveRoster] = useState(false);
  const [fields, setFields] = useState<Record<keyof Pose, string>>({
    x: savedPose?.x.toString() ?? '', y: savedPose?.y.toString() ?? '', z: savedPose?.z.toString() ?? '',
    pitch: savedPose?.pitch.toString() ?? '', rotation: savedPose?.rotation.toString() ?? '',
  });
  const action = useAction();
  const pose = readPose(fields);
  const sensors: ClusterSensorConfig[] = pose ? roster.map(type => ({ type, ...pose })) : [];
  const savedCoverage = savedPose ? cluster?.sensors ?? [] : [];
  const coverage = preserveRoster ? savedCoverage : sensors;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      if (!roomId) throw new Error('Choose a room for this cluster.');
      if (cluster && preserveRoster) {
        const saved = await api.saveCluster(cluster.id, { room_id: roomId });
        onSaved(saved.id);
        return;
      }
      if (!cluster && !roster.length) throw new Error('Select at least one sensor to create the cluster.');
      if (roster.length && !pose) throw new Error('Enter all five pose values. Pitch and yaw must be at least 0° and below 360°.');
      if (cluster) {
        const saved = await api.saveCluster(cluster.id, {
          room_id: roomId,
          sensors: sensors.map(sensor => ({ ...sensor, cluster_id: cluster.id })),
        });
        onSaved(saved.id);
      } else {
        const saved = await api.createCluster({ cluster_identifier: stringField(form, 'identifier'), room_id: roomId, sensors });
        onSaved(saved.id, saved.credential);
      }
    }, cluster ? 'Cluster saved.' : '');
  }

  const editingPose = !preserveRoster && roster.length > 0;
  return <div className="split-layout">
    <Panel title="Coverage preview" detail="Illustrative top-down sectors using the measured range and field of view for each sensor.">
      <Plan building={building} rooms={rooms} selected={roomId} coverage={coverage} />
      {coverage.length === 0 && <p className="empty">Enter a shared pose and choose sensors to preview coverage.</p>}
      <ul className="coverage-legend">{sensorTypes.map(type => {
        const { color, name, fov, range } = sensorSpecs[type];
        return <li key={type}><i style={{ backgroundColor: color }} /><strong>{name}</strong><span>{range} m · {fov}°</span></li>;
      })}</ul>
      {pose && !preserveRoster && <p className="text-sm text-slate-600">Mount {displayNumber(pose.z)} m · pitch {displayNumber(pose.pitch)}° · yaw {displayNumber(pose.rotation)}°</p>}
      <p className="mt-2 text-sm text-slate-600">Sectors use the saved or draft x/y position and yaw. Mounting height, pitch, walls and obstructions affect real coverage.</p>
    </Panel>
    <Panel title={cluster ? 'Edit cluster' : 'New cluster'} detail="Save the room, active sensor roster and shared mounting pose together.">
      <form className="form-stack" onSubmit={submit}>
        {!cluster && <Field label="Cluster identifier"><input name="identifier" required maxLength={100} /></Field>}
        <Field label="Room"><select value={roomId} required onChange={event => setRoomId(event.target.value)}>
          {!roomId && <option value="">Choose a room</option>}
          {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
        </select></Field>
        {cluster && <label className="check-row"><input type="checkbox" checked={preserveRoster}
          onChange={event => setPreserveRoster(event.target.checked)} />
          <span><strong>Change room only</strong><small>Keep the saved sensors and pose.</small></span></label>}
        {!preserveRoster && <fieldset className="form-stack"><legend>Active sensors</legend>
          <div className="roster">{sensorTypes.map(type => <label key={type} className="check-row">
            <input type="checkbox" checked={roster.includes(type)} onChange={event => {
              const checked = event.target.checked;
              setRoster(previous => checked ? [...previous, type] : previous.filter(item => item !== type));
            }} /><span>{sensorSpecs[type].name}</span>
          </label>)}</div>
          {cluster && roster.length === 0 && <p className="text-sm text-slate-600">Saving an empty roster disables every active sensor in this cluster.</p>}
        </fieldset>}
        {editingPose && <fieldset className="form-stack"><legend>Shared pose</legend>
          {cluster?.sensors.length && !savedPose ? <Notice>Existing sensors have different poses. Enter one pose for the complete roster.</Notice> : null}
          <div className="fields-grid">{dimensions.map(({ key, label, min, max }) =>
            <Field key={key} label={label}><input type="number" step="any" required min={min} max={max}
              value={fields[key]} onChange={event => setFields(previous => ({ ...previous, [key]: event.target.value }))} /></Field>)}
          </div>
          <p className="text-sm text-slate-600">Yaw is drawn clockwise from up. Both angles accept 0° to below 360°.</p>
        </fieldset>}
        <Feedback action={action} />
        <button className="button button-primary self-start" disabled={action.busy}>{action.busy ? 'Saving…' : cluster ? 'Save cluster' : 'Create cluster'}</button>
      </form>
    </Panel>
  </div>;
}

export function Clusters({ api, building }: { api: Api; building: Building }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const [rooms, clusters] = await Promise.all([api.rooms(building.id, signal), api.clusters(building.id, signal)]);
    return { rooms: rooms.rooms, clusters: clusters.clusters };
  }, [api, building.id]);
  const { data, error, reload } = useRemote(load);
  const [selected, setSelected] = useState<string>();
  const [credential, setCredential] = useState<string>();
  const cluster = data?.clusters.find(item => item.id === selected);

  return <div className="page-stack">
    {error && <Notice kind="error" retry={reload}>{error}</Notice>}
    {!data && !error && <Notice>Loading sensor clusters…</Notice>}
    {credential && <Panel title="Cluster creation credential" detail="Copy this value if needed. The backend returns it once and currently authenticates telemetry with the cluster identifier.">
      <div className="credential"><code>{credential}</code><button className="button button-secondary" onClick={() => setCredential(undefined)}>Dismiss</button></div>
    </Panel>}
    {data && <Panel title="Clusters" detail="Select a cluster to view or change its configuration."
      action={<button className="button button-secondary" disabled={!data.rooms.length} onClick={() => setSelected(undefined)}><Plus size={16} /> New cluster</button>}>
      {data.clusters.length ? <div className="cluster-picker">{data.clusters.map(item =>
        <button className="cluster-option" key={item.id} aria-pressed={item.id === selected} onClick={() => setSelected(item.id)}>
          <Radar size={20} aria-hidden="true" /><span><strong>{item.cluster_identifier}</strong>
            <small>{data.rooms.find(room => room.id === item.room_id)?.name ?? 'Unknown room'} · {item.sensors.length} active · {item.enabled ? 'Enabled' : 'Disabled'}</small></span>
        </button>)}</div> : <p className="empty">No clusters configured.</p>}
    </Panel>}
    {data && (data.rooms.length
      ? (selected === undefined || cluster) && <ClusterEditor key={selected ?? 'new'} api={api} building={building} rooms={data.rooms}
          cluster={cluster} onSaved={(id, value) => {
            setSelected(id);
            if (value) setCredential(value);
            reload();
          }} />
      : <Notice>Create a room in Building & rooms before adding a cluster.</Notice>)}
  </div>;
}
