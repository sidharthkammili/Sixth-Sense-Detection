import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, Bell, Clock3, Layers3, RefreshCw, Users } from 'lucide-react';
import { DataSourceSchema } from '@ssd/contracts';
import type { Alert, Building, DashboardQuery, DashboardResponse, DashboardRoom, Forecast, LatestReading } from '@ssd/contracts';
import type { Api } from './api';
import { BuildingPlan } from './plan';
import { useRemote } from './remote';
import { Feedback, Field, Notice, Panel, displayNumber, formatTime, percentage, useAction } from './ui';

const sourceLabels = {
  physical: 'Physical sensors', isaacsim: 'Isaac Sim', demo: 'Demo readings',
} satisfies Record<DashboardQuery['source'], string>;
const utcHour = (hour: number) => `${hour.toString().padStart(2, '0')}:00`;

function readingLabel(reading: LatestReading | null) {
  // No reading means presence is unknown. A reported count of zero is a measurement.
  if (reading === null) return 'Unknown';
  return reading.present ? 'Occupied' : 'Empty';
}

function ReadingBadge({ reading }: { reading: LatestReading | null }) {
  const presenceStyle = reading?.present ? 'badge-good' : 'badge-neutral';
  const badgeStyle = reading?.stale ? 'badge-warn' : presenceStyle;
  return <span className={`badge ${badgeStyle}`}>
    {readingLabel(reading)}{reading?.stale && ' · Stale'}
  </span>;
}

function Metric({ label, value, description, icon: Icon }: {
  label: string; value: number; description: string; icon: typeof Activity;
}) {
  return <div className="metric">
    <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={18} aria-hidden="true" /></span></div>
    <strong>{value}</strong><p>{description}</p>
  </div>;
}

function RoomPicker({ rooms, selected, onChange }: {
  rooms: DashboardRoom[]; selected: string | null; onChange: (id: string) => void;
}) {
  return <Field label="Room"><select value={selected ?? ''} onChange={event => onChange(event.target.value)}>
    {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
  </select></Field>;
}

function RoomReading({ room }: { room: DashboardRoom }) {
  const latest = room.latest;
  return <div className="reading">
    <div className="reading-header"><div><h3>{room.name}</h3><p>{room.restricted ? 'Restricted room' : 'Open room'} · capacity {room.capacity} people</p></div><ReadingBadge reading={latest} /></div>
    {latest ? <dl className="definition-grid">
      <div><dt>Headcount</dt><dd>{latest.count ?? 'Unavailable'}</dd></div>
      <div><dt>Reported confidence</dt><dd>{percentage(latest.confidence)}</dd></div>
      <div><dt>Count bounds</dt><dd>{latest.lower_count == null && latest.upper_count == null
        ? 'Unavailable' : `${latest.lower_count ?? '—'} to ${latest.upper_count ?? '—'}`}</dd></div>
      <div><dt>Captured</dt><dd>{formatTime(latest.captured_at)}</dd></div>
      <div><dt>Received</dt><dd>{formatTime(latest.received_at)}</dd></div>
      <div><dt>Event</dt><dd>{latest.event_type}</dd></div>
    </dl> : <p className="empty">No readings received for this room and source.</p>}
  </div>;
}

function Overview({ snapshot, onRoom }: { snapshot: DashboardResponse; onRoom: (id: string) => void }) {
  const rooms = snapshot.rooms;
  const roomsWithCurrentReadings = rooms.filter(room => room.latest && !room.latest.stale);
  const occupiedFractionByRoom = new Map(rooms.map(room => [room.id, room.heatmap.occupied_fraction]));
  const selectedRoom = rooms.find(room => room.id === snapshot.selected_room_id);
  return <div className="page-stack">
    <div className="metrics">
      <Metric label="Monitored rooms" value={rooms.length} description="Configured in this building" icon={Layers3} />
      <Metric label="Occupied now" value={roomsWithCurrentReadings.filter(room => room.latest?.present).length} description={`Among ${roomsWithCurrentReadings.length} rooms with current readings`} icon={Users} />
      <Metric label="Unknown or stale" value={rooms.length - roomsWithCurrentReadings.length} description="Rooms without a current reading" icon={Clock3} />
      <Metric label="Open alerts" value={snapshot.alerts.filter(alert => !alert.acknowledged_at).length} description="Among the latest 100 alerts" icon={Bell} />
    </div>
    <div className="split-layout split-reading">
      <Panel title="Room activity" detail="Share of observed time occupied · last 24 hours">
        <BuildingPlan building={snapshot.building} rooms={rooms} selectedRoomId={selectedRoom?.id} occupiedFractionByRoom={occupiedFractionByRoom} />
        <div className="activity-legend"><span><i /> 0%</span><span><i /> 100%</span><span><i /> No observations</span></div>
      </Panel>
      <Panel title="Latest reading" detail="Presence, headcount and confidence for the selected room.">
        {selectedRoom ? <div className="form-stack">
          <RoomPicker rooms={rooms} selected={selectedRoom.id} onChange={onRoom} /><RoomReading room={selectedRoom} />
        </div>
          : <p className="empty">Configure a room to see its latest reading here.</p>}
      </Panel>
    </div>
    <Panel title="Room observations" detail="Observed duration and explicit entry events in the last 24 hours.">
      {rooms.length ? <><p className="mb-2 text-xs text-slate-600 sm:hidden">Scroll to view all columns.</p>
        <div className="table-wrap" role="region" aria-label="Room observations table" tabIndex={0}><table>
        <thead><tr><th scope="col">Room</th><th scope="col">Latest presence</th><th scope="col">Headcount</th>
          <th scope="col">Occupied / observed</th><th scope="col">Entry events</th></tr></thead>
        <tbody>{rooms.map(item => <tr key={item.id}>
          <th scope="row"><button className="text-button" type="button" onClick={() => onRoom(item.id)}>{item.name}</button>
            {item.restricted && <small className="table-note">Restricted</small>}</th>
          <td><ReadingBadge reading={item.latest} /></td><td>{item.latest?.count ?? '—'}</td>
          <td>{item.heatmap.occupied_fraction === null ? 'No observations'
            : `${displayNumber(item.heatmap.occupied_minutes)} / ${displayNumber(item.heatmap.observed_minutes)} min · ${percentage(item.heatmap.occupied_fraction)}`}</td>
          <td>{item.heatmap.entry_events}</td>
        </tr>)}</tbody>
      </table></div></> : <p className="empty">No rooms configured. Add a room in Building & rooms.</p>}
    </Panel>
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

function ForecastPage({ snapshot, onRoom }: { snapshot: DashboardResponse; onRoom: (id: string) => void }) {
  const forecast = snapshot.forecast;
  const estimates = forecast.slots.some(slot => slot.expected !== null);
  return <Panel title="Hourly headcount" detail={`${forecast.target_date} · ${forecast.time_zone} · ${forecast.model}`}>
    {snapshot.rooms.length > 0 && <div className="mb-5 max-w-xs"><RoomPicker rooms={snapshot.rooms} selected={snapshot.selected_room_id} onChange={onRoom} /></div>}
    {estimates ? <><div className="forecast-plot"><ForecastPlot forecast={forecast} /></div>
      <p className="my-3 text-sm text-slate-600">People per hour · vertical bars show {Math.round(forecast.interval_level * 100)}% prediction intervals when available.</p></>
      : <p className="empty">{snapshot.rooms.length ? 'Insufficient history for an hourly estimate from this source.' : 'Configure a room before viewing forecasts.'}</p>}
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
  </Panel>;
}

export function Monitoring({ api, building, page }: { api: Api; building: Building; page: 'overview' | 'alerts' | 'forecast' }) {
  const [source, setSource] = useState<DashboardQuery['source']>('physical');
  const [requestedRoomId, setRequestedRoomId] = useState<string>();
  // Omitting room_id lets the dashboard endpoint choose the default room.
  const loadDashboard = useCallback((signal: AbortSignal) => api.dashboard({
    building_id: building.id, source, room_id: requestedRoomId,
  }, signal), [api, building.id, source, requestedRoomId]);
  const { data: snapshot, error, reload } = useRemote(loadDashboard, 5_000);

  let pageContent: ReactNode;
  if (snapshot) {
    switch (page) {
      case 'overview':
        pageContent = <Overview snapshot={snapshot} onRoom={setRequestedRoomId} />;
        break;
      case 'forecast':
        pageContent = <ForecastPage snapshot={snapshot} onRoom={setRequestedRoomId} />;
        break;
      case 'alerts':
        pageContent = <Panel title="Restricted-room alerts" detail="Latest 100 alerts for the selected source.">
          {snapshot.alerts.length ? <ul className="alerts">{snapshot.alerts.map(alert => <AlertItem key={alert.id} api={api} alert={alert} refresh={reload} />)}</ul>
            : <p className="empty">No restricted-room alerts for this source.</p>}
        </Panel>;
        break;
    }
  }

  return <div className="page-stack">
    <div className="monitor-toolbar">
      <div><Field label="Monitoring source"><select value={source} onChange={event => setSource(DataSourceSchema.parse(event.target.value))}>
        {Object.entries(sourceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></Field>
      <p>The API reports each monitoring feed separately.</p></div>
      <div className="monitor-refresh">
        {snapshot && <span>Updated {formatTime(snapshot.updated_at)}</span>}
        <button className="button button-secondary" type="button" onClick={reload}><RefreshCw size={15} /> Refresh</button>
      </div>
    </div>
    {source === 'demo' && <Notice>Demo readings are synthetic.</Notice>}
    {error && <Notice kind="error" retry={reload}>{error}</Notice>}
    {!snapshot && !error && <Notice>Loading monitoring data…</Notice>}
    {pageContent}
  </div>;
}
