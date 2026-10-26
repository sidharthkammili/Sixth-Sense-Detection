import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../server/app.mjs';
import { createClient, openStore } from '../server/store.mjs';

test('a legacy six-column sensor table migrates without losing saved markers', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ssd-legacy-rotation-'));
  let db;
  try {
    db = new DatabaseSync(join(directory, 'sixth-sense.sqlite'));
    db.exec('CREATE TABLE sensors (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL)');
    db.prepare('INSERT INTO sensors VALUES (?,?,?,?,?,?)').run('old-sensor', 'old-room', 'Existing marker', 'thermal', 0.2, 0.7);
    db.close(); db = openStore(directory);
    assert.deepEqual({ ...db.prepare('SELECT * FROM sensors WHERE id=?').get('old-sensor') }, {
      id: 'old-sensor', room_id: 'old-room', name: 'Existing marker', type: 'thermal', x: 0.2, y: 0.7, rotation: 0,
    });
    assert.throws(() => db.prepare('UPDATE sensors SET rotation=360 WHERE id=?').run('old-sensor'), /CHECK constraint failed/);
    db.prepare('UPDATE sensors SET rotation=359.999 WHERE id=?').run('old-sensor');
    db.close(); db = openStore(directory);
    assert.equal(db.prepare('SELECT rotation FROM sensors WHERE id=?').get('old-sensor').rotation, 359.999);
    assert.equal(db.prepare('PRAGMA table_info(sensors)').all().filter(column => column.name === 'rotation').length, 1);
  } finally { db?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('sensor pose HTTP contract enforces [0,360), ownership, and restart persistence', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ssd-rotation-http-'));
  const { app, db } = createApplication({ dataDir: directory, demoEnabled: false, secureCookies: false });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${server.address().port}`, cookie, csrf, sensorId, buildingId, roomId, closed = false;
  const request = async (path, method = 'GET', body, authCookie = cookie, authCsrf = csrf) => {
    const response = await fetch(base + path, { method, headers: {
      'Content-Type': 'application/json', ...(authCookie ? { Cookie: authCookie } : {}), ...(authCsrf ? { 'X-CSRF-Token': authCsrf } : {}),
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  try {
    const setup = await request('/api/setup', 'POST', { name: 'Rotation tester', email: 'rotation@example.com', password: 'rotation-test-password', building_name: 'Rotation test' });
    assert.equal(setup.status, 201); cookie = setup.cookie; csrf = setup.data.csrf;
    const login = await request('/api/login', 'POST', { email: 'rotation@example.com', password: 'rotation-test-password' });
    assert.equal(login.status, 200); assert.equal(login.data.user.name, 'Rotation tester'); assert.ok(login.data.user.client_id);
    cookie = login.cookie; csrf = login.data.csrf;
    buildingId = (await request('/api/buildings')).data.buildings[0].id;
    const room = await request('/api/rooms', 'POST', { building_id: buildingId, name: 'Pose room', capacity: 10, restricted: false, x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
    assert.equal(room.status, 201); roomId = room.data.room.id;
    const newSensor = { room_id: roomId, name: 'Directional marker', type: 'thermal', x: 0.4, y: 0.6 };

    for (const angle of [0, 90, 359.999]) await t.test(`POST accepts numeric rotation ${angle}`, async () => {
      const result = await request('/api/sensors', 'POST', { ...newSensor, rotation: angle });
      assert.equal(result.status, 201); assert.equal(result.data.sensor.rotation, angle); assert.equal(typeof result.data.sensor.rotation, 'number');
      sensorId ??= result.data.sensor.id;
    });
    const invalid = [['negative', -0.1], ['360', 360], ['above 360', 361], ['numeric string', '90'], ['null', null], ['missing', undefined]];
    for (const [label, angle] of invalid) await t.test(`POST rejects ${label} rotation`, async () => {
      const count = db.prepare('SELECT COUNT(*) AS n FROM sensors').get().n;
      assert.equal((await request('/api/sensors', 'POST', { ...newSensor, rotation: angle })).status, 422);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sensors').get().n, count);
    });
    for (const [label, angle] of invalid) await t.test(`PATCH rejects ${label} rotation without changing the pose`, async () => {
      const before = { ...db.prepare('SELECT * FROM sensors WHERE id=?').get(sensorId) };
      assert.equal((await request(`/api/sensors/${sensorId}`, 'PATCH', { x: 0.8, y: 0.2, rotation: angle })).status, 422);
      assert.deepEqual({ ...db.prepare('SELECT * FROM sensors WHERE id=?').get(sensorId) }, before);
    });
    for (const angle of [0, 90, 359.999]) await t.test(`PATCH saves rotation ${angle} and GET returns it`, async () => {
      assert.equal((await request(`/api/sensors/${sensorId}`, 'PATCH', { x: 0.65, y: 0.35, rotation: angle })).status, 200);
      const rooms = (await request(`/api/rooms?building_id=${buildingId}`)).data.rooms;
      const saved = rooms.find(r => r.id === roomId).sensors.find(s => s.id === sensorId);
      assert.equal(saved.rotation, angle); assert.equal(saved.x, 0.65); assert.equal(saved.y, 0.35);
    });
    await t.test('unauthenticated and cross-client pose changes are rejected', async () => {
      assert.equal((await request(`/api/sensors/${sensorId}`, 'PATCH', { x: 0.2, y: 0.2, rotation: 0 }, '', '')).status, 401);
      createClient(db, { email: 'other-rotation@example.com', password: 'other-rotation-password', name: 'Other tester', demo: false });
      const other = await request('/api/login', 'POST', { email: 'other-rotation@example.com', password: 'other-rotation-password' });
      assert.equal(other.status, 200);
      assert.equal((await request(`/api/sensors/${sensorId}`, 'PATCH', { x: 0.2, y: 0.2, rotation: 0 }, other.cookie, other.data.csrf)).status, 404);
    });
    await t.test('rotation survives a full server and SQLite restart', async () => {
      await new Promise(resolve => server.close(resolve)); db.close(); closed = true;
      const next = createApplication({ dataDir: directory, demoEnabled: false, secureCookies: false });
      const nextServer = createServer(next.app);
      try {
        await new Promise(resolve => nextServer.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${nextServer.address().port}`;
        const result = await request(`/api/rooms?building_id=${buildingId}`);
        assert.equal(result.status, 200);
        const saved = result.data.rooms.find(r => r.id === roomId).sensors.find(s => s.id === sensorId);
        assert.equal(saved.rotation, 359.999); assert.equal(saved.x, 0.65); assert.equal(saved.y, 0.35);
      } finally { await new Promise(resolve => nextServer.close(resolve)); next.db.close(); }
    });
  } finally {
    if (!closed) { await new Promise(resolve => server.close(resolve)); db.close(); }
    rmSync(directory, { recursive: true, force: true });
  }
});
