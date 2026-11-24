import { useCallback, useState } from 'react';
import { Bell, Layers3, RefreshCw } from 'lucide-react';
import type { Alert, Building, DataSource, Forecast, Room, RoomHistoryResponse } from '@ssd/contracts';
import type { Api } from './api';
import { HeatmapDisplay } from './heatmap';
import { MonitoringSource } from './monitoring-source';
import { useRemote } from './remote';
import { Feedback, Field, Notice, Panel, displayNumber, formatTime, percentage, useAction } from './ui';

const utcHour = (hour: number) => `${hour.toString().padStart(2, '0')}:00`;

function Metric({ label, value, description, icon: Icon }: {
  label: string; value: number | string; description: string; icon: typeof Bell;
}) {
  return <div className="metric">
    <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={18} aria-hidden="true" /></span></div>
    <strong>{value}</strong><p>{description}</p>
  </div>;
}

export function RoomPicker({ rooms, selected, onChange }: {
  rooms: Room[]; selected: string; onChange: (id: string) => void;
}) {
  return <Field label="Room"><select aria-label="Room" value={selected} onChange={event => onChange(event.target.value)}>
    {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
  </select></Field>;
}

function RoomReading({ room, history }: { room: Room; history: RoomHistoryResponse }) {
  const latest = history.history.at(-1);
  const stale = latest && Math.floor((history.updated_at - Date.parse(latest.captured_at)) / 1000) > 60;
  return <div className="reading">
    <div className="reading-header">
      <div><h3>{room.name}</h3><p>{room.restricted ? 'Restricted room' : 'Open room'} · capacity {room.capacity} people</p></div>
      {stale && <span className="badge badge-warn">Stale</span>}
    </div>
    {latest ? <dl className="definition-grid">
      <div><dt>Headcount</dt><dd>{latest.count ?? 'Unavailable'}</dd></div>
      <div><dt>Captured</dt><dd>{formatTime(latest.captured_at)}</dd></div>
    </dl> : <p className="empty">No readings received for this room and source.</p>}
  </div>;
}

function RecentReadings({ history }: { history: RoomHistoryResponse }) {
  if (history.history.length === 0) return <p className="empty">No observations for this room and source.</p>;
  return <div className="table-wrap" role="region" aria-label="Room observations table" tabIndex={0}>
    <table className="min-w-0">
      <thead><tr><th scope="col">Captured</th><th scope="col">Headcount</th></tr></thead>
      <tbody>{history.history.slice().reverse().map((reading, index) => <tr key={`${reading.captured_at}-${index}`}>
        <th scope="row">{formatTime(reading.captured_at)}</th><td>{reading.count ?? 'Unavailable'}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function AlertItem({ api, alert, refresh }: { api: Api; alert: Alert; refresh: () => void }) {
  const action = useAction();
  return <li className="alert-item">
    <div className="alert-icon"><Bell size={18} aria-hidden="true" /></div>
    <div><div className="flex flex-wrap items-center gap-2"><h3>{alert.room_name}</h3>
      <span className={`badge ${alert.acknowledged_at ? 'badge-neutral' : 'badge-warn'}`}>{alert.acknowledged_at ? 'Acknowledged' : 'Open'}</span></div>
      <p>{alert.message}</p>
      <small>Detected {formatTime(alert.detected_at)} · captured {formatTime(alert.captured_at)}</small>
      {alert.acknowledged_at && <small>Acknowledged {formatTime(alert.acknowledged_at)}</small>}
      <Feedback action={action} />
    </div>
    {!alert.acknowledged_at && <button className="button button-secondary" type="button" disabled={action.busy || Boolean(action.success)}
      onClick={() => void action.run(async () => { await api.acknowledge(alert.id); refresh(); }, 'Acknowledged.')}>
      {action.busy ? 'Saving…' : 'Acknowledge'}
    </button>}
  </li>;
}

function ForecastPlot({ forecast }: { forecast: Forecast }) {
  const size = { left: 55, right: 685, top: 21, bottom: 205 };
  const max = Math.max(1, ...forecast.slots.map(slot => slot.upper ?? slot.expected ?? 0));
  const x = (hour: number) => size.left + hour * (size.right - size.left) / 23;
  const y = (value: number) => size.bottom - (value / max) * (size.bottom - size.top);
  return <svg viewBox="0 0 710 242" role="img" aria-label="Predicted headcount by hour in UTC, with 95 percent interval bars">
    {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
      const value = ratio * max;
      return <g key={ratio}><line x1={size.left} x2={size.right} y1={y(value)} y2={y(value)} stroke="#dbe5eb" />
        <text x={size.left - 8} y={y(value) + 4} textAnchor="end" fill="#53687a" fontSize="12">{displayNumber(value)}</text></g>;
    })}
    {[0, 4, 8, 12, 16, 20, 23].map(hour => <text key={hour} x={x(hour)} y={size.bottom + 19} textAnchor="middle"
      fill="#53687a" fontSize="12">{utcHour(hour)}</text>)}
    {forecast.slots.map((slot, index) => {
      if (slot.expected === null) return null;
      const previous = forecast.slots[index - 1];
      return <g key={slot.hour}>
        <title>{utcHour(slot.hour)} UTC · {displayNumber(slot.expected)} people</title>
        {slot.lower !== null && slot.upper !== null && <line x1={x(slot.hour)} x2={x(slot.hour)}
          y1={y(slot.lower)} y2={y(slot.upper)} stroke="#78b7ad" strokeWidth="3" />}
        {previous?.expected != null && <line x1={x(previous.hour)} x2={x(slot.hour)} y1={y(previous.expected)}
          y2={y(slot.expected)} stroke="#187b69" strokeWidth="2" />}
        <circle cx={x(slot.hour)} cy={y(slot.expected)} r="3" fill="#126456" />
      </g>;
    })}
  </svg>;
}

function RoomForecast({ forecast }: { forecast: Forecast }) {
  const estimates = forecast.slots.some(slot => slot.expected !== null);
  return <>
    <p className="mb-4 text-sm text-slate-600">{forecast.target_date} · {forecast.time_zone} · {forecast.model}</p>
    {estimates ? <><div className="forecast-plot"><ForecastPlot forecast={forecast} /></div>
      <p className="my-3 text-sm text-slate-600">People per hour · vertical bars show {Math.round(forecast.interval_level * 100)}% prediction intervals when available.</p></>
      : <p className="empty">Insufficient history for an hourly estimate from this source.</p>}
    <dl className="definition-grid">
      <div><dt>Evaluated samples</dt><dd>{forecast.evaluated_samples}</dd></div>
      <div><dt>Holdout mean absolute error</dt><dd>{forecast.holdout_mae === null ? 'Unavailable' : `${displayNumber(forecast.holdout_mae)} people`}</dd></div>
      <div><dt>Holdout interval coverage</dt><dd>{percentage(forecast.interval_coverage)}</dd></div>
    </dl>
    {estimates && <details className="forecast-details"><summary>View hourly values</summary>
      <div className="table-wrap" role="region" aria-label="Hourly forecast table" tabIndex={0}><table><thead><tr><th scope="col">Hour (UTC)</th><th scope="col">Expected people</th>
        <th scope="col">Lower</th><th scope="col">Upper</th><th scope="col">Samples</th></tr></thead>
        <tbody>{forecast.slots.map(slot => <tr key={slot.hour}><th scope="row">{utcHour(slot.hour)}</th>
          <td>{slot.expected === null ? 'Unavailable' : displayNumber(slot.expected)}</td>
          <td>{slot.lower === null ? '—' : displayNumber(slot.lower)}</td>
          <td>{slot.upper === null ? '—' : displayNumber(slot.upper)}</td><td>{slot.samples}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </>;
}

export function Monitoring({ api, building, page, source, onSourceChange }: {
  api: Api; building: Building; page: 'overview' | 'alerts' | 'forecast';
  source: DataSource; onSourceChange: (source: DataSource) => void;
}) {
  const [requestedRoomId, setRequestedRoomId] = useState<string>();
  const showRooms = page !== 'alerts';
  const showAlerts = page !== 'forecast';
  const showHeatmap = page === 'overview';
  const loadRooms = useCallback(async (signal: AbortSignal) => {
    if (showRooms) return api.rooms(building.id, signal);
  }, [api, building.id, showRooms]);
  const roomRequest = useRemote(loadRooms);
  const rooms = roomRequest.data?.rooms ?? [];
  const selectedRoom = rooms.find(room => room.id === requestedRoomId) ?? rooms[0];
  const roomId = selectedRoom?.id;
  // Preserve the forecast's history window while keeping the Overview response small.
  const historyLimit = page === 'forecast' ? '50000' : '10';
  const loadHistory = useCallback(async (signal: AbortSignal) => {
    if (roomId) return api.roomHistory(roomId, { source, limit: historyLimit }, signal);
  }, [api, roomId, source, historyLimit]);
  const loadHeatmap = useCallback(async (signal: AbortSignal) => {
    if (!showHeatmap) return;
    const end = Date.now();
    const start = new Date(end - 86_400_000).toISOString();
    return api.heatmap({ building_id: building.id, source, start, end: new Date(end).toISOString() }, signal);
  }, [api, building.id, source, showHeatmap]);
  const loadAlerts = useCallback(async (signal: AbortSignal) => {
    if (showAlerts) return api.buildingAlerts({ building_id: building.id, source }, signal);
  }, [api, building.id, source, showAlerts]);
  const history = useRemote(loadHistory, roomId ? 5_000 : undefined);
  const heatmap = useRemote(loadHeatmap, showHeatmap ? 5_000 : undefined);
  const alerts = useRemote(loadAlerts, showAlerts ? 5_000 : undefined);
  const updatedAt = Math.max(history.data?.updated_at ?? 0, heatmap.data?.updated_at ?? 0, alerts.data?.updated_at ?? 0);

  function refresh() {
    if (showRooms) roomRequest.reload();
    if (roomId) history.reload();
    if (showHeatmap) heatmap.reload();
    if (showAlerts) alerts.reload();
  }

  return <div className="page-stack">
    <div className="monitor-toolbar">
      <div><MonitoringSource source={source} onChange={onSourceChange} />
      <p>The API reports each monitoring feed separately.</p></div>
      <div className="monitor-refresh">
        {updatedAt > 0 && <span>Updated {formatTime(updatedAt)}</span>}
        <button className="button button-secondary" type="button" onClick={refresh}><RefreshCw size={15} /> Refresh</button>
      </div>
    </div>
    {source === 'demo' && <Notice>Demo readings are synthetic.</Notice>}
    {showRooms && roomRequest.error && <Notice kind="error" retry={roomRequest.reload}>{roomRequest.error}</Notice>}
    {showRooms && !roomRequest.data && !roomRequest.error && <Notice>Loading rooms…</Notice>}
    {showAlerts && alerts.error && <Notice kind="error" retry={alerts.reload}>{alerts.error}</Notice>}
    {roomId && history.error && <Notice kind="error" retry={history.reload}>{history.error}</Notice>}
    {page === 'overview' && roomRequest.data && <>
      <div className="grid gap-3 min-[380px]:grid-cols-2">
        <Metric label="Monitored rooms" value={rooms.length} description="Configured in this building" icon={Layers3} />
        <Metric label="Open alerts" value={alerts.data?.alerts.filter(alert => !alert.acknowledged_at).length ?? '—'}
          description="Among the latest 100 alerts" icon={Bell} />
      </div>
      <div className="split-layout split-reading">
        <Panel title="Accumulated occupancy (person-seconds)" detail="Last 24 hours · 1 m × 1 m cells">
          {heatmap.error ? <Notice kind="error" retry={heatmap.reload}>{heatmap.error}</Notice>
            : heatmap.data ? <HeatmapDisplay building={building} rooms={rooms} heatmap={heatmap.data} selectedRoomId={roomId} />
              : <Notice>Loading heatmap…</Notice>}
        </Panel>
        <Panel title="Latest reading" detail="Headcount for the selected room.">
          {selectedRoom ? <div className="form-stack">
            <RoomPicker rooms={rooms} selected={selectedRoom.id} onChange={setRequestedRoomId} />
            {history.data && <RoomReading room={selectedRoom} history={history.data} />}
            {!history.data && !history.error && <Notice>Loading room history…</Notice>}
          </div> : <p className="empty">Configure a room to see its latest reading here.</p>}
        </Panel>
      </div>
      <Panel title="Room observations" detail="Up to 10 recent headcount readings for the selected room.">
        {!selectedRoom && <p className="empty">No rooms configured. Add a room in Building & rooms.</p>}
        {history.data && <RecentReadings history={history.data} />}
      </Panel>
    </>}
    {page === 'forecast' && roomRequest.data && <Panel title="Hourly headcount">
      {selectedRoom ? <>
        <div className="mb-5 max-w-xs"><RoomPicker rooms={rooms} selected={selectedRoom.id} onChange={setRequestedRoomId} /></div>
        {history.data && <RoomForecast forecast={history.data.forecast} />}
        {!history.data && !history.error && <Notice>Loading forecast…</Notice>}
      </> : <p className="empty">Configure a room before viewing forecasts.</p>}
    </Panel>}
    {page === 'alerts' && <Panel title="Restricted-room alerts" detail="Latest 100 alerts for the selected source.">
      {alerts.data && (alerts.data.alerts.length
        ? <ul className="alerts">{alerts.data.alerts.map(alert => <AlertItem key={alert.id} api={api} alert={alert} refresh={alerts.reload} />)}</ul>
        : <p className="empty">No restricted-room alerts for this source.</p>)}
      {!alerts.data && !alerts.error && <Notice>Loading alerts…</Notice>}
    </Panel>}
  </div>;
}
