import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Radar } from 'lucide-react';
import type { Building, Cluster, ClusterSensorConfig, Room, Sensor } from '@ssd/contracts';
import type { Api } from './api';
import { useRemote } from './remote';
import { BuildingPlan, sensorSpecs } from './plan';
import { DeleteAction } from './delete-action';
import { Feedback, Field, Notice, Panel, displayNumber, stringField, useAction } from './ui';

const sensorTypes = ['mmwave', 'thermal', 'husky'] as const satisfies readonly Sensor['type'][];
type SensorPose = Pick<Sensor, 'x' | 'y' | 'z' | 'pitch' | 'rotation'>;
type PoseDraft = Record<keyof SensorPose, string>;

const poseFields: { key: keyof SensorPose; label: string; min?: number; max?: number }[] = [
  { key: 'x', label: 'Mount x offset (m)' },
  { key: 'y', label: 'Mount y offset (m)' },
  { key: 'z', label: 'Mounting height · z (m)' },
  { key: 'pitch', label: 'Pitch (°)', min: 0, max: 360 },
  { key: 'rotation', label: 'Yaw · rotation (°)', min: 0, max: 360 },
];

function getSharedSensorPose(sensors: Sensor[]): SensorPose | undefined {
  const firstSensor = sensors[0];
  if (!firstSensor) return;
  const allSharePose = sensors.every(sensor =>
    sensor.x === firstSensor.x && sensor.y === firstSensor.y && sensor.z === firstSensor.z &&
    sensor.pitch === firstSensor.pitch && sensor.rotation === firstSensor.rotation);
  return allSharePose ? firstSensor : undefined;
}

function parsePoseDraft(values: PoseDraft): SensorPose | undefined {
  if (Object.values(values).some(value => !value.trim() || !Number.isFinite(Number(value)))) return;
  const pose = { x: Number(values.x), y: Number(values.y), z: Number(values.z),
    pitch: Number(values.pitch), rotation: Number(values.rotation) };
  if (pose.pitch < 0 || pose.pitch >= 360 || pose.rotation < 0 || pose.rotation >= 360) return;
  return pose;
}

function ClusterEditor({ api, building, rooms, cluster, onSaved, onDeleted }: {
  api: Api; building: Building; rooms: Room[]; cluster?: Cluster; onSaved: (id: string, credential?: string) => void;
  onDeleted: (id: string) => void;
}) {
  const savedSensors = cluster?.sensors ?? [];
  const savedPose = getSharedSensorPose(savedSensors);
  const [roomId, setRoomId] = useState(cluster?.room_id ?? rooms[0]?.id ?? '');
  const [selectedSensorTypes, setSelectedSensorTypes] = useState<Sensor['type'][]>(savedSensors.map(sensor => sensor.type));
  const [moveRoomOnly, setMoveRoomOnly] = useState(false);
  const [poseDraft, setPoseDraft] = useState<PoseDraft>({
    x: savedPose?.x.toString() ?? '', y: savedPose?.y.toString() ?? '', z: savedPose?.z.toString() ?? '',
    pitch: savedPose?.pitch.toString() ?? '', rotation: savedPose?.rotation.toString() ?? '',
  });
  const action = useAction();
  const draftPose = parsePoseDraft(poseDraft);
  // The API stores pose per sensor. Every sensor in this roster shares the cluster's mounting pose.
  const sensorConfigs: ClusterSensorConfig[] = draftPose ? selectedSensorTypes.map(type => ({ type, ...draftPose })) : [];
  const savedCoverage = savedPose ? savedSensors : [];
  const previewSensors = moveRoomOnly ? savedCoverage : sensorConfigs;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      if (!roomId) throw new Error('Choose a room for this cluster.');
      if (cluster && moveRoomOnly) {
        // Omitting sensors preserves the roster. An empty array disables every sensor, and null is invalid.
        const saved = await api.saveCluster(cluster.id, { room_id: roomId });
        onSaved(saved.id);
        return;
      }
      if (!cluster && !selectedSensorTypes.length) throw new Error('Select at least one sensor to create the cluster.');
      if (selectedSensorTypes.length && !draftPose) throw new Error('Enter all five pose values. Pitch and yaw must be at least 0° and below 360°.');
      if (cluster) {
        // The backend updates the room, roster, and poses in one transaction and rolls back together on a write error.
        const saved = await api.saveCluster(cluster.id, {
          room_id: roomId,
          sensors: sensorConfigs.map(sensor => ({ ...sensor, cluster_id: cluster.id })),
        });
        onSaved(saved.id);
      } else {
        const saved = await api.createCluster({
          cluster_identifier: stringField(form, 'identifier'), room_id: roomId, sensors: sensorConfigs,
        });
        onSaved(saved.id, saved.credential);
      }
    }, cluster ? 'Cluster saved.' : '');
  }

  const showPoseFields = !moveRoomOnly && selectedSensorTypes.length > 0;
  const hasMixedSensorPoses = savedSensors.length > 0 && !savedPose;
  return <div className="split-layout">
    <Panel title="Coverage preview" detail="Illustrative top-down sectors using the measured range and field of view for each sensor.">
      <BuildingPlan building={building} rooms={rooms} selectedRoomId={roomId} coverage={previewSensors} />
      {previewSensors.length === 0 && <p className="empty">Enter a shared pose and choose sensors to preview coverage.</p>}
      <ul className="coverage-legend">{sensorTypes.map(type => {
        const { color, name, fov, range } = sensorSpecs[type];
        return <li key={type}><i style={{ backgroundColor: color }} /><strong>{name}</strong><span>{range} m · {fov}°</span></li>;
      })}</ul>
      {draftPose && !moveRoomOnly && <p className="text-sm text-slate-600">Mount {displayNumber(draftPose.z)} m · pitch {displayNumber(draftPose.pitch)}° · yaw {displayNumber(draftPose.rotation)}°</p>}
      <p className="mt-2 text-sm text-slate-600">Sectors use the saved or draft x/y position and yaw. Mounting height, pitch, walls and obstructions affect real coverage.</p>
    </Panel>
    <Panel title={cluster ? 'Edit cluster' : 'New cluster'} detail="Save the room, active sensor roster and shared mounting pose together.">
      <form className="form-stack" onSubmit={submit}>
        {!cluster && <Field label="Cluster identifier"><input name="identifier" required maxLength={100} /></Field>}
        <Field label="Room"><select value={roomId} required onChange={event => setRoomId(event.target.value)}>
          {!roomId && <option value="">Choose a room</option>}
          {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
        </select></Field>
        {cluster && <label className="check-row"><input type="checkbox" checked={moveRoomOnly}
          onChange={event => setMoveRoomOnly(event.target.checked)} />
          <span><strong>Change room only</strong><small>Keep the saved sensors and pose.</small></span></label>}
        {!moveRoomOnly && <fieldset className="form-stack"><legend>Active sensors</legend>
          <div className="roster">{sensorTypes.map(type => <label key={type} className="check-row">
            <input type="checkbox" checked={selectedSensorTypes.includes(type)} onChange={event => {
              const checked = event.target.checked;
              setSelectedSensorTypes(previous => checked ? [...previous, type] : previous.filter(item => item !== type));
            }} /><span>{sensorSpecs[type].name}</span>
          </label>)}</div>
          {cluster && selectedSensorTypes.length === 0 && <p className="text-sm text-slate-600">Saving an empty roster disables every active sensor in this cluster.</p>}
        </fieldset>}
        {showPoseFields && <fieldset className="form-stack"><legend>Shared pose</legend>
          {hasMixedSensorPoses && <Notice>Existing sensors have different poses. Enter one pose for the complete roster.</Notice>}
          <div className="fields-grid">{poseFields.map(({ key, label, min, max }) =>
            <Field key={key} label={label}><input type="number" step="any" required min={min} max={max}
              value={poseDraft[key]} onChange={event => setPoseDraft(previous => ({ ...previous, [key]: event.target.value }))} /></Field>)}
          </div>
          <p className="text-sm text-slate-600">Yaw is drawn clockwise from up. Both angles accept 0° to below 360°.</p>
        </fieldset>}
        <Feedback action={action} />
        <button className="button button-primary self-start" disabled={action.busy}>{action.busy ? 'Saving…' : cluster ? 'Save cluster' : 'Create cluster'}</button>
        {cluster && <DeleteAction kind="cluster" name={cluster.cluster_identifier} disabled={action.busy}
          onDelete={() => api.deleteCluster(cluster.id)} onDeleted={() => onDeleted(cluster.id)} />}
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
  const [selectedClusterId, setSelectedClusterId] = useState<string>();
  const [credential, setCredential] = useState<{ clusterId: string; value: string }>();
  const [deletedClusterIds, setDeletedClusterIds] = useState<string[]>([]);
  const [reloadAfterDelete, setReloadAfterDelete] = useState(false);
  const clusters = data?.clusters.filter(cluster => !deletedClusterIds.includes(cluster.id)) ?? [];
  const selectedCluster = clusters.find(cluster => cluster.id === selectedClusterId);
  const canShowEditor = selectedClusterId === undefined || selectedCluster !== undefined;

  function handleClusterSaved(clusterId: string, newCredential?: string) {
    setSelectedClusterId(clusterId);
    if (newCredential) setCredential({ clusterId, value: newCredential });
    setReloadAfterDelete(false);
    reload();
  }

  function handleClusterDeleted(clusterId: string) {
    setDeletedClusterIds(previous => [...previous, clusterId]);
    setSelectedClusterId(undefined);
    setCredential(previous => previous?.clusterId === clusterId ? undefined : previous);
    setReloadAfterDelete(true);
    reload();
  }

  return <div className="page-stack">
    {error && <Notice kind="error" retry={reload}>
      {reloadAfterDelete && 'Cluster deleted, but the configuration could not refresh. '}{error}
    </Notice>}
    {!data && !error && <Notice>Loading sensor clusters…</Notice>}
    {credential && <Panel title="Cluster creation credential" detail="Copy this value if needed. The backend returns it once and currently authenticates telemetry with the cluster identifier.">
      <div className="credential"><code>{credential.value}</code><button className="button button-secondary" onClick={() => setCredential(undefined)}>Dismiss</button></div>
    </Panel>}
    {data && <Panel title="Clusters" detail="Select a cluster to view or change its configuration."
      action={<button className="button button-secondary" disabled={!data.rooms.length} onClick={() => setSelectedClusterId(undefined)}><Plus size={16} /> New cluster</button>}>
      {clusters.length ? <div className="cluster-picker">{clusters.map(item =>
        <button className="cluster-option" key={item.id} aria-pressed={item.id === selectedClusterId} onClick={() => setSelectedClusterId(item.id)}>
          <Radar size={20} aria-hidden="true" /><span><strong>{item.cluster_identifier}</strong>
            <small>{data.rooms.find(room => room.id === item.room_id)?.name ?? 'Unknown room'} · {item.sensors.length} active · {item.enabled ? 'Enabled' : 'Disabled'}</small></span>
        </button>)}</div> : <p className="empty">No clusters configured.</p>}
    </Panel>}
    {data && data.rooms.length === 0 && <Notice>Create a room in Building & rooms before adding a cluster.</Notice>}
    {data && data.rooms.length > 0 && canShowEditor &&
      <ClusterEditor key={selectedClusterId ?? 'new'} api={api} building={building} rooms={data.rooms}
        cluster={selectedCluster} onSaved={handleClusterSaved} onDeleted={handleClusterDeleted} />}
  </div>;
}
