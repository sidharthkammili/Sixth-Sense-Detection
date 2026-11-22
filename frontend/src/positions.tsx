import { useCallback, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Building, DataSource } from '@ssd/contracts';
import type { Api } from './api';
import { RoomPicker } from './monitoring';
import { MonitoringSource } from './monitoring-source';
import { BuildingPlan } from './plan';
import { useRemote } from './remote';
import { Notice, Panel, formatTime } from './ui';

export function Positions({ api, building, source, onSourceChange }: {
  api: Api; building: Building; source: DataSource; onSourceChange: (source: DataSource) => void;
}) {
  const [requestedRoomId, setRequestedRoomId] = useState<string>();
  const loadRooms = useCallback((signal: AbortSignal) => api.rooms(building.id, signal), [api, building.id]);
  const roomRequest = useRemote(loadRooms);
  const rooms = roomRequest.data?.rooms ?? [];
  const roomId = rooms.find(room => room.id === requestedRoomId)?.id ?? rooms[0]?.id;
  const loadHistory = useCallback(async (signal: AbortSignal) => {
    if (roomId) return api.roomHistory(roomId, { source, limit: '1' }, signal);
  }, [api, roomId, source]);
  const history = useRemote(loadHistory, roomId ? 5_000 : undefined);
  const latest = history.data?.history.at(-1);

  return <div className="page-stack">
    <div className="monitor-toolbar">
      <div className="flex flex-wrap gap-3">
        <MonitoringSource source={source} onChange={onSourceChange} />
        {roomId && <RoomPicker rooms={rooms} selected={roomId} onChange={setRequestedRoomId} />}
      </div>
      <button className="button button-secondary" type="button" onClick={() => {
        roomRequest.reload();
        if (roomId) history.reload();
      }}><RefreshCw size={15} /> Refresh</button>
    </div>
    {source === 'demo' && <Notice>Demo readings are synthetic.</Notice>}
    <Panel title="Latest reading positions">
      {roomRequest.error && <Notice kind="error" retry={roomRequest.reload}>{roomRequest.error}</Notice>}
      {!roomRequest.data && !roomRequest.error && <Notice>Loading rooms…</Notice>}
      {roomRequest.data && <>
        {history.error && <Notice kind="error" retry={history.reload}>{history.error}</Notice>}
        {roomId && !history.data && !history.error && <Notice>Loading latest reading…</Notice>}
        <BuildingPlan building={building} rooms={rooms} selectedRoomId={roomId} positions={latest?.positions ?? []} />
        {!roomId && <p className="empty">Configure a room to view its recorded positions.</p>}
        {history.data && !latest && <p className="empty">No readings received for this room and source.</p>}
        {latest && <p className="mt-3 text-sm text-slate-600">
          {latest.positions.length === 0 && 'No positions were recorded. '}
          Captured <time dateTime={latest.captured_at}>{formatTime(latest.captured_at)}</time>
        </p>}
      </>}
    </Panel>
  </div>;
}
