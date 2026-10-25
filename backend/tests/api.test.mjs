import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createApplication } from '../server/app.mjs';
import { createClient, insertReading } from '../server/store.mjs';

test('API preserves authentication, ownership, alerts, telemetry, and saved configuration', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'sixth-sense-test-'));
  const { app, db } = createApplication({ dataDir: directory });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, { method = 'GET', body, cookie, csrf, sensorKey, origin } = {}) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...(sensorKey ? { 'X-Sensor-Key': sensorKey } : {}), ...(origin ? { Origin: origin } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { response, data, status: response.status };
  };
  try {
    let cookie, csrf, building, room, key;
    await t.test('first-account setup creates a server session and cannot be repeated', async () => {
      const initial = await request('/api/session'); assert.equal(initial.data.setup_required, true);
      assert.equal((await request('/api/setup', { method: 'POST', body: { name: 'Invalid', email: 'invalid', password: 'short' } })).status, 422);
      const result = await request('/api/setup', { method: 'POST', body: { name: 'Test client', email: 'test@example.com', password: 'a-unique-test-password', building_name: 'Test building' } });
      assert.equal(result.status, 201); cookie = result.response.headers.get('set-cookie').split(';')[0]; csrf = result.data.csrf;
      assert.match(result.response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
      assert.equal((await request('/api/setup', { method: 'POST', body: {} })).status, 409);
      building = (await request('/api/buildings', { cookie })).data.buildings[0];
      room = (await request(`/api/rooms?building_id=${building.id}`, { cookie })).data.rooms.find(r => r.restricted);
      // Tests create their own isolated client instead of exposing or reusing any real sensor key.
      const created = createClient(db, { name: 'Other client', email: 'other@example.com', password: 'a-different-test-password' });
      key = created.sensorKey;
    });
    await t.test('unauthenticated and cross-client reads/writes are rejected', async () => {
      assert.equal((await request('/api/buildings')).status, 401);
      const other = db.prepare('SELECT * FROM buildings WHERE id!=?').get(building.id);
      assert.equal((await request(`/api/rooms?building_id=${other.id}`, { cookie })).status, 404);
      const otherRoom = db.prepare('SELECT * FROM rooms WHERE building_id=?').get(other.id);
      assert.equal((await request(`/api/rooms/${otherRoom.id}`, { method: 'PATCH', cookie, csrf, body: { ...otherRoom, restricted: false } })).status, 404);
      const sensorId = db.prepare('SELECT id FROM sensors WHERE room_id=?').get(room.id).id;
      assert.equal((await request('/api/telemetry', { method: 'POST', sensorKey: key, body: { event_id: 'wrong-client', room_id: room.id, sensor_id: sensorId, source: 'physical', captured_at: new Date().toISOString(), present: true, count: 1 } })).status, 404);
    });
    await t.test('CSRF and cross-origin mutations are rejected', async () => {
      assert.equal((await request('/api/demo/step', { method: 'POST', cookie, body: { building_id: building.id } })).status, 403);
      assert.equal((await request('/api/demo/step', { method: 'POST', cookie, csrf, origin: 'https://example.com', body: { building_id: building.id } })).status, 403);
    });
    await t.test('demo advances produce clearly separate readings and a restricted-room alert', async () => {
      for (let i = 0; i < 2; i++) assert.equal((await request('/api/demo/step', { method: 'POST', cookie, csrf, body: { building_id: building.id } })).status, 200);
      const d = (await request(`/api/dashboard?building_id=${building.id}&source=demo`, { cookie })).data;
      assert.ok(d.alerts.length > 0); assert.equal(d.source, 'demo'); assert.equal(d.rooms[0].latest.calibrated, false);
    });
    await t.test('room geometry, restrictions, and sensor positions persist', async () => {
      const result = await request('/api/rooms', { method: 'POST', cookie, csrf, body: { building_id: building.id, name: 'Saved room', capacity: 12, restricted: true, x: 0.2, y: 0.3, width: 0.2, height: 0.3 } });
      assert.equal(result.status, 201);
      const roomId = result.data.room.id;
      assert.equal((await request(`/api/rooms/${roomId}`, { method: 'PATCH', cookie, csrf, body: { ...result.data.room, x: 0.4 } })).status, 200);
      const sensor = await request('/api/sensors', { method: 'POST', cookie, csrf, body: { room_id: roomId, name: 'Thermal marker', type: 'thermal', x: 0.4, y: 0.6, rotation: 0 } });
      assert.equal(sensor.status, 201);
      const stored = (await request(`/api/rooms?building_id=${building.id}`, { cookie })).data.rooms.find(r => r.id === roomId);
      assert.equal(stored.x, 0.4); assert.equal(stored.restricted, true); assert.equal(stored.sensors[0].x, 0.4);
      assert.equal((await request(`/api/rooms/${roomId}`, { method: 'PATCH', cookie, csrf, body: { ...stored, x: 0.99 } })).status, 422);
    });
    await t.test('valid floor-plan bytes save and return only to their owner', async () => {
      const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      assert.equal((await request('/api/floor-plan', { method: 'POST', cookie, csrf, body: { building_id: building.id, type: 'image/png', data } })).status, 200);
      const file = await request(`/api/floor-plan?building_id=${building.id}`, { cookie });
      assert.equal(file.status, 200); assert.deepEqual(file.data, Buffer.from(data, 'base64'));
      assert.equal((await request(`/api/floor-plan?building_id=${building.id}`)).status, 401);
    });
    await t.test('repeated readings create one entry alert, duplicates are ignored, reentry creates another', async () => {
      const client = db.prepare('SELECT * FROM users WHERE email=?').get('test@example.com');
      const baseReading = { room_id: room.id, sensor_id: 'test-fusion', source: 'physical', positions: [], duration_seconds: 5, confidence: null };
      const initialTime = Date.now() - 30_000;
      const put = (id, offset, count) => insertReading(db, client.client_id, { ...baseReading, event_id: id, captured_at: new Date(initialTime + offset * 1000).toISOString(), present: count > 0, count });
      put('empty', 0, 0); put('entry', 1, 1); put('occupied', 2, 1);
      assert.equal(put('entry', 1, 1).duplicate, true);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE room_id=? AND source='physical'").get(room.id).n, 1);
      put('exit', 3, 0); put('reentry', 4, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE room_id=? AND source='physical'").get(room.id).n, 2);
      const alerts = (await request(`/api/dashboard?building_id=${building.id}&source=physical`, { cookie })).data.alerts;
      assert.equal((await request(`/api/alerts/${alerts[0].id}`, { method: 'PATCH', cookie, csrf, body: {} })).status, 200);
      assert.ok(db.prepare('SELECT acknowledged_at FROM alerts WHERE id=?').get(alerts[0].id).acknowledged_at);
    });
    await t.test('out-of-order packets do not overwrite current occupancy or create false new alerts', async () => {
      const client = db.prepare('SELECT * FROM users WHERE email=?').get('test@example.com');
      const before = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE room_id=?').get(room.id).n;
      insertReading(db, client.client_id, { event_id: 'old-packet', room_id: room.id, sensor_id: 'test', source: 'physical', captured_at: new Date(Date.now() - 3_600_000).toISOString(), present: false, count: 0, positions: [] });
      const d = (await request(`/api/dashboard?building_id=${building.id}&source=physical`, { cookie })).data;
      assert.equal(d.rooms.find(r => r.id === room.id).latest.count, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE room_id=?').get(room.id).n, before);
    });
    await t.test('stale data is marked unknown and heatmap integrates duration without counting each reading as a visit', async () => {
      const client = db.prepare('SELECT * FROM users WHERE email=?').get('test@example.com');
      for (let i = 0; i < 2; i++) insertReading(db, client.client_id, { event_id: `stale-${i}`, room_id: room.id, sensor_id: 'test', source: 'isaac_sim', captured_at: new Date(Date.now() - (120 - i * 5) * 1000).toISOString(), present: true, count: 2, positions: [], duration_seconds: 5, event_type: i === 0 ? 'entry' : 'reading' });
      const d = (await request(`/api/dashboard?building_id=${building.id}&source=isaac_sim`, { cookie })).data;
      const r = d.rooms.find(r => r.id === room.id);
      assert.equal(r.latest.stale, true); assert.equal(r.heatmap.entry_events, 1); assert.equal(r.heatmap.occupied_minutes, 10 / 60);
      assert.equal(d.rooms.find(r => !r.restricted).latest, null);
    });
    await t.test('telemetry API authenticates, validates unknown counts, and rejects invented demo source', async () => {
      const client = db.prepare('SELECT * FROM users WHERE email=?').get('test@example.com');
      const sensorKey = 'test-only-ingestion-key';
      const { hash } = await import('../server/store.mjs');
      db.prepare('UPDATE clients SET sensor_key_hash=? WHERE id=?').run(hash(sensorKey), client.client_id);
      const sensorId = db.prepare('SELECT id FROM sensors WHERE room_id=?').get(room.id).id;
      const body = { event_id: 'presence-only', room_id: room.id, sensor_id: sensorId, source: 'physical', captured_at: new Date().toISOString(), present: true, count: null };
      assert.equal((await request('/api/telemetry', { method: 'POST', body })).status, 401);
      assert.equal((await request('/api/telemetry', { method: 'POST', sensorKey, body })).status, 201);
      assert.equal((await request('/api/telemetry', { method: 'POST', sensorKey, body })).data.duplicate, true);
      assert.equal((await request('/api/telemetry', { method: 'POST', sensorKey, body: { ...body, event_id: 'bad', count: 0 } })).status, 422);
      assert.equal((await request('/api/telemetry', { method: 'POST', sensorKey, body: { ...body, source: 'demo' } })).status, 422);
    });
    await t.test('logout invalidates the session', async () => {
      assert.equal((await request('/api/logout', { method: 'POST', cookie, csrf, body: {} })).status, 200);
      assert.equal((await request('/api/buildings', { cookie })).status, 401);
    });
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); rmSync(directory, { recursive: true, force: true }); }
});
