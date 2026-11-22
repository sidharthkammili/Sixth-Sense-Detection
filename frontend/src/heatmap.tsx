import { useCallback, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Building, BuildingHeatmapResponse, DataSource, Room } from '@ssd/contracts';
import type { Api } from './api';
import { MonitoringSource } from './monitoring-source';
import { BuildingPlan, heatmapPalette } from './plan';
import { useRemote } from './remote';
import { Field, Notice, Panel, displayNumber, formatTime } from './ui';

const timePresets = [
  { minutes: 1, label: 'Last 1 minute' },
  { minutes: 5, label: 'Last 5 minutes' },
  { minutes: 30, label: 'Last 30 minutes' },
  { minutes: 60, label: 'Last 1 hour' },
  { minutes: 360, label: 'Last 6 hours' },
  { minutes: 1440, label: 'Last 24 hours' },
];

type TimeRange = { start: string; end: string };

function recentRange(minutes: number): TimeRange {
  const end = Date.now();
  return { start: new Date(end - minutes * 60_000).toISOString(), end: new Date(end).toISOString() };
}

function localDateTime(timestamp: string) {
  const date = new Date(timestamp);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

export function HeatmapDisplay({ building, rooms, heatmap, selectedRoomId }: {
  building: Building; rooms: Room[]; heatmap: BuildingHeatmapResponse; selectedRoomId?: string;
}) {
  const minimumScaleMax = (Date.parse(heatmap.end) - Date.parse(heatmap.start)) / 10_000;
  const scaleMax = heatmap.cells.reduce((maximum, cell) => Math.max(maximum, cell.occupancy), minimumScaleMax);

  return <>
    {heatmap.cells.length
      ? <BuildingPlan building={building} rooms={rooms} heatmap={{ ...heatmap, scaleMax }} selectedRoomId={selectedRoomId} />
      : <p className="empty">Heatmap data is unavailable for this source and time range.</p>}
    <div className="mt-4 max-w-xs text-xs text-slate-700" role="group" aria-label="Occupancy color scale">
      <div className="flex h-3 overflow-hidden rounded-sm border border-slate-300" aria-hidden="true">
        {heatmapPalette.map(color => <span key={color} className="flex-1" style={{ backgroundColor: color }} />)}
      </div>
      <div className="mt-1 flex justify-between gap-2"><span>0</span><span>{displayNumber(scaleMax, 4)} person-seconds</span></div>
    </div>
  </>;
}

export function Heatmap({ api, building, source, onSourceChange }: {
  api: Api; building: Building; source: DataSource; onSourceChange: (source: DataSource) => void;
}) {
  const [presetMinutes, setPresetMinutes] = useState(1440);
  const [range, setRange] = useState(() => recentRange(1440));
  const [customRange, setCustomRange] = useState<TimeRange>();
  const [rangeError, setRangeError] = useState('');
  const { start, end } = range;
  const loadHeatmap = useCallback((signal: AbortSignal) =>
    api.heatmap({ building_id: building.id, source, start, end }, signal), [api, building.id, source, start, end]);
  const loadRooms = useCallback((signal: AbortSignal) => api.rooms(building.id, signal), [api, building.id]);
  const heatmap = useRemote(loadHeatmap);
  const rooms = useRemote(loadRooms);

  function chooseRange(value: string) {
    setRangeError('');
    if (value === 'custom') {
      setCustomRange({ start: localDateTime(start), end: localDateTime(end) });
    } else {
      const minutes = Number(value);
      setPresetMinutes(minutes);
      setCustomRange(undefined);
      setRange(recentRange(minutes));
    }
  }

  function applyCustomRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customRange) return;
    const startTime = Date.parse(customRange.start);
    const endTime = Date.parse(customRange.end);
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime >= endTime) {
      setRangeError('Enter a start date and time before the end.');
      return;
    }
    setRangeError('');
    const next = { start: new Date(startTime).toISOString(), end: new Date(endTime).toISOString() };
    if (next.start === start && next.end === end) heatmap.reload();
    else setRange(next);
  }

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
          <select value={customRange ? 'custom' : presetMinutes} onChange={event => chooseRange(event.target.value)}>
            {timePresets.map(({ minutes, label }) => <option key={minutes} value={minutes}>{label}</option>)}
            <option value="custom">Custom range</option>
          </select>
        </Field>
      </div>
      <button className="button button-secondary" type="button" onClick={() => {
        if (customRange) heatmap.reload();
        else setRange(recentRange(presetMinutes));
      }}>
        <RefreshCw size={15} /> Refresh
      </button>
    </div>
    {customRange && <form className="flex flex-wrap items-end gap-3" onSubmit={applyCustomRange}>
      <Field label="Start date and time">
        <input type="datetime-local" step="1" required value={customRange.start} onChange={event => {
          setCustomRange({ ...customRange, start: event.target.value });
          setRangeError('');
        }} />
      </Field>
      <Field label="End date and time">
        <input type="datetime-local" step="1" required value={customRange.end} onChange={event => {
          setCustomRange({ ...customRange, end: event.target.value });
          setRangeError('');
        }} />
      </Field>
      <button className="button button-primary">Apply range</button>
    </form>}
    {rangeError && <Notice kind="error">{rangeError}</Notice>}
    <p className="text-sm text-slate-600">
      Requested range (local time) · <time dateTime={start} title={start}>{formatTime(start)}</time>
      {' to '}<time dateTime={end} title={end}>{formatTime(end)}</time>
    </p>
    {source === 'demo' && <Notice>Demo readings are synthetic.</Notice>}
    <Panel title="Accumulated occupancy (person-seconds)" detail="Each full cell covers 1 m × 1 m.">
      {grid}
    </Panel>
  </div>;
}
