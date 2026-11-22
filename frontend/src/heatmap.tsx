import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Building, BuildingHeatmapResponse, DataSource, Room } from '@ssd/contracts';
import type { Api } from './api';
import { MonitoringSource } from './monitoring-source';
import { BuildingPlan, heatmapPalette } from './plan';
import { useRemote } from './remote';
import { Field, Notice, Panel, formatTime } from './ui';

function recentRange(hours: number) {
  const end = Date.now();
  return { hours, start: new Date(end - hours * 3_600_000).toISOString(), end: new Date(end).toISOString() };
}

export function HeatmapDisplay({ building, rooms, heatmap, selectedRoomId }: {
  building: Building; rooms: Room[]; heatmap: BuildingHeatmapResponse; selectedRoomId?: string;
}) {
  if (heatmap.cells.length === 0) return <p className="empty">Heatmap data is unavailable for this source and time range.</p>;

  return <>
    <BuildingPlan building={building} rooms={rooms} heatmap={heatmap} selectedRoomId={selectedRoomId} />
    <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-700" aria-label="Occupancy color scale">
      {heatmapPalette.map((color, index) => <li key={color} className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3.5 rounded-sm border border-slate-400" style={{ backgroundColor: color }} />
        {index === 10 ? '10+' : index}
      </li>)}
    </ul>
  </>;
}

export function Heatmap({ api, building, source, onSourceChange }: {
  api: Api; building: Building; source: DataSource; onSourceChange: (source: DataSource) => void;
}) {
  const [range, setRange] = useState(() => recentRange(24));
  const { start, end } = range;
  const loadHeatmap = useCallback((signal: AbortSignal) =>
    api.heatmap({ building_id: building.id, source, start, end }, signal), [api, building.id, source, start, end]);
  const loadRooms = useCallback((signal: AbortSignal) => api.rooms(building.id, signal), [api, building.id]);
  const heatmap = useRemote(loadHeatmap);
  const rooms = useRemote(loadRooms);

  let grid: ReactNode;
  if (heatmap.error) {
    grid = <Notice kind="error" retry={heatmap.reload}>{heatmap.error}</Notice>;
  } else if (rooms.error) {
    grid = <Notice kind="error" retry={rooms.reload}>{rooms.error}</Notice>;
  } else if (!heatmap.data || !rooms.data) {
    grid = <Notice>Loading heatmap…</Notice>;
  } else {
    grid = <HeatmapDisplay building={building} rooms={rooms.data.rooms} heatmap={heatmap.data} />;
  }

  return <div className="page-stack">
    <div className="monitor-toolbar">
      <div className="flex flex-wrap gap-3">
        <MonitoringSource source={source} onChange={onSourceChange} />
        <Field label="Time range">
          <select value={range.hours} onChange={event => setRange(recentRange(Number(event.target.value)))}>
            <option value={1}>Last hour</option>
            <option value={6}>Last 6 hours</option>
            <option value={24}>Last 24 hours</option>
          </select>
        </Field>
      </div>
      <button className="button button-secondary" type="button" onClick={() => setRange(recentRange(range.hours))}>
        <RefreshCw size={15} /> Refresh
      </button>
    </div>
    <p className="text-sm text-slate-600">
      Requested range (local time) · <time dateTime={start} title={start}>{formatTime(start)}</time>
      {' to '}<time dateTime={end} title={end}>{formatTime(end)}</time>
    </p>
    {source === 'demo' && <Notice>Demo readings are synthetic.</Notice>}
    <Panel title="Accumulated occupancy (person-seconds)" detail="Each full cell covers 1 m × 1 m. The color scale tops out at 10 person-seconds.">
      {grid}
    </Panel>
  </div>;
}
