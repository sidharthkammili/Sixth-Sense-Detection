// Old index.mjs constructs all API endpoints in this file 

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, sep } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { openStore, createClient, insertReading, verifyPassword, hash, now } from './store.mjs';
import { forecast } from './prediction.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function loadEnvironment() {
  const path = resolve(root, '.env');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^\s*(SSD_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnvironment();

class APIError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function requireValue(condition, message, status = 422) {
  if (!condition) throw new APIError(status, message);
}
function text(value, name, max = 100) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.length <= max, `${name} is required (maximum ${max} characters).`);
  return value.trim();
}
function normalized(value, name) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1, `${name} must be between 0 and 1.`);
  return value;
}
function geometry(body) {
  const x = normalized(body.x, 'x'), y = normalized(body.y, 'y');
  const width = normalized(body.width, 'width'), height = normalized(body.height, 'height');
  requireValue(width >= 0.05 && height >= 0.05 && x + width <= 1.000001 && y + height <= 1.000001, 'The room must fit within the floor plan and be at least 5% wide and tall.');
  return { x, y, width, height };
}
async function readJSON(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 7_500_000) throw new APIError(413, 'The upload is too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    requireValue(body && typeof body === 'object' && !Array.isArray(body), 'A JSON object is required.', 400);
    return body;
  } catch (error) { if (error instanceof APIError) throw error; throw new APIError(400, 'Invalid JSON.'); }
}
const userPublic = user => ({ id: user.id, name: user.name, email: user.email, client_id: user.client_id });

export function createApplication({ dataDir = resolve(root, process.env.SSD_DATA_DIR || 'data'), demoEnabled = process.env.SSD_DEMO_ENABLED !== 'false', secureCookies = process.env.SSD_SECURE_COOKIES === 'true' } = {}) {
  const db = openStore(dataDir);
  const loginAttempts = new Map();
  const demoSteps = new Map();
  function response(res, status, data, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(data));
  }
  function authenticate(req) {
    const cookie = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith('ssd_session='))?.slice(12);
    requireValue(cookie && cookie.length < 200, 'Please sign in.', 401);
    const session = db.prepare('SELECT sessions.csrf,sessions.expires_at,users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?').get(hash(cookie), Date.now());
    requireValue(session, 'Your session expired. Please sign in.', 401);
    if (!['GET', 'HEAD'].includes(req.method)) requireValue(req.headers['x-csrf-token'] === session.csrf, 'Refresh the page and try again.', 403);
    return session;
  }
  function sessionHeaders(userId) {
    db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
    const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(hash(token), userId, csrf, Date.now() + 8 * 3_600_000);
    return { csrf, headers: { 'Set-Cookie': `ssd_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secureCookies ? '; Secure' : ''}` } };
  }
  function buildingFor(id, user) {
    const row = db.prepare('SELECT id,name,plan_type FROM buildings WHERE id=? AND client_id=?').get(id, user.client_id);
    requireValue(row, 'Building not found.', 404);
    return row;
  }
  function roomFor(id, user) {
    const row = db.prepare('SELECT rooms.* FROM rooms JOIN buildings ON buildings.id=rooms.building_id WHERE rooms.id=? AND buildings.client_id=?').get(id, user.client_id);
    requireValue(row, 'Room not found.', 404);
    return row;
  }
  function validateReading(body, clientId) {
    const r = { event_id: text(body.event_id, 'event_id'), room_id: text(body.room_id, 'room_id'), sensor_id: text(body.sensor_id, 'sensor_id'), source: body.source, captured_at: body.captured_at, present: body.present, count: body.count ?? null, confidence: body.confidence ?? null, calibrated: body.calibrated ?? false, lower_count: body.lower_count ?? null, upper_count: body.upper_count ?? null, positions: body.positions ?? [], duration_seconds: body.duration_seconds ?? 0, event_type: body.event_type ?? 'reading' };
    requireValue(['physical', 'isaac_sim'].includes(r.source), 'source must be physical or isaac_sim.');
    const instant = Date.parse(r.captured_at);
    requireValue(typeof r.captured_at === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(r.captured_at) && Number.isFinite(instant) && instant <= Date.now() + 60_000, 'captured_at must include a time zone and cannot be more than 60 seconds in the future.');
    r.captured_at = new Date(instant).toISOString();
    requireValue(typeof r.present === 'boolean', 'present must be a boolean.');
    requireValue(r.count === null || (Number.isInteger(r.count) && r.count >= 0 && r.count <= 100_000), 'count must be a nonnegative integer or null.');
    requireValue(r.count === null || r.present === (r.count > 0), 'present and count disagree.');
    requireValue(r.confidence === null || (typeof r.confidence === 'number' && Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1), 'confidence must be between 0 and 1 or null.');
    requireValue(typeof r.calibrated === 'boolean', 'calibrated must be a boolean.');
    requireValue((r.lower_count === null && r.upper_count === null) || (Number.isInteger(r.lower_count) && Number.isInteger(r.upper_count) && r.lower_count >= 0 && r.upper_count >= r.lower_count && (r.count === null || (r.count >= r.lower_count && r.count <= r.upper_count))), 'Supply both count interval bounds in order, containing the estimate.');
    requireValue(Array.isArray(r.positions) && r.positions.length <= 1000, 'positions must be an array with at most 1000 positions.');
    for (const p of r.positions) { requireValue(p && typeof p === 'object' && !Array.isArray(p), 'Each position must be an object.'); normalized(p.x, 'position.x'); normalized(p.y, 'position.y'); }
    requireValue(Number.isInteger(r.duration_seconds) && r.duration_seconds >= 0 && r.duration_seconds <= 300, 'duration_seconds must be an integer between 0 and 300.');
    requireValue(['reading', 'entry', 'exit'].includes(r.event_type), 'Invalid event_type.');
    requireValue(r.event_type !== 'entry' || r.present, 'An entry event must indicate presence.');
    const sensor = db.prepare('SELECT sensors.id FROM sensors JOIN rooms ON rooms.id=sensors.room_id JOIN buildings ON buildings.id=rooms.building_id WHERE sensors.id=? AND sensors.room_id=? AND buildings.client_id=?').get(r.sensor_id, r.room_id, clientId);
    requireValue(sensor, 'Sensor is not registered to this room.', 404);
    return r;
  }
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost'), path = url.pathname;
      if (req.headers.origin && !['GET', 'HEAD'].includes(req.method)) {
        const origin = new URL(req.headers.origin);
        requireValue(origin.host === req.headers.host, 'Cross-origin requests are not allowed.', 403);
      }
      if (path === '/api/health' && req.method === 'GET') return response(res, 200, { status: 'ok' });
      if (path === '/api/session' && req.method === 'GET') {
        const setupRequired = !db.prepare('SELECT id FROM users LIMIT 1').get();
        try { const user = authenticate(req); return response(res, 200, { user: userPublic(user), csrf: user.csrf, setup_required: false, demo_enabled: demoEnabled }); }
        catch (error) { if (error.status !== 401) throw error; return response(res, 200, { user: null, setup_required: setupRequired, demo_enabled: demoEnabled }); }
      }
      if (path === '/api/setup' && req.method === 'POST') {
        requireValue(!db.prepare('SELECT id FROM users LIMIT 1').get(), 'Initial setup is already complete.', 409);
        const b = await readJSON(req);
        // Recheck after awaiting the body so concurrent setup requests cannot both create accounts.
        requireValue(!db.prepare('SELECT id FROM users LIMIT 1').get(), 'Initial setup is already complete.', 409);
        requireValue(typeof b.password === 'string' && b.password.length >= 12 && b.password.length <= 256, 'Use a password between 12 and 256 characters.');
        requireValue(typeof b.email === 'string' && b.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email), 'Enter a valid email address.');
        const created = createClient(db, { email: b.email, password: b.password, name: text(b.name, 'name'), buildingName: text(b.building_name || 'Sample building', 'building_name'), demo: demoEnabled });
        const session = sessionHeaders(created.userId);
        const user = db.prepare('SELECT * FROM users WHERE id=?').get(created.userId);
        return response(res, 201, { user: userPublic(user), csrf: session.csrf }, session.headers);
      }
      if (path === '/api/login' && req.method === 'POST') {
        const b = await readJSON(req), email = text(b.email, 'email', 254).toLowerCase();
        requireValue(typeof b.password === 'string' && b.password.length <= 256, 'Invalid credentials.', 401);
        const attemptKey = `${req.socket.remoteAddress}:${email}`;
        const prior = loginAttempts.get(attemptKey);
        const attempt = prior && Date.now() - prior.start < 900_000 ? prior : { count: 0, start: Date.now() };
        requireValue(attempt.count < 10, 'Too many attempts. Try again in 15 minutes.', 429);
        attempt.count++; loginAttempts.set(attemptKey, attempt);
        if (loginAttempts.size > 1000) for (const [k, v] of loginAttempts) if (Date.now() - v.start >= 900_000) loginAttempts.delete(k);
        const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
        requireValue(user && verifyPassword(b.password, user.password_hash), 'Email or password is incorrect.', 401);
        loginAttempts.delete(attemptKey);
        const session = sessionHeaders(user.id);
        return response(res, 200, { user: userPublic(user), csrf: session.csrf }, session.headers);
      }
      if (path === '/api/telemetry' && req.method === 'POST') {
        const key = req.headers['x-sensor-key'];
        requireValue(typeof key === 'string' && key.length <= 200, 'A sensor key is required.', 401);
        const client = db.prepare('SELECT id FROM clients WHERE sensor_key_hash=?').get(hash(key));
        requireValue(client, 'Invalid sensor key.', 401);
        const b = await readJSON(req), r = validateReading(b, client.id);
        const result = insertReading(db, client.id, r);
        return response(res, result.duplicate ? 200 : 201, { accepted: true, ...result });
      }
      if (path.startsWith('/api/')) {
        const user = authenticate(req);
        if (path === '/api/logout' && req.method === 'POST') {
          const cookie = req.headers.cookie.split(';').map(s => s.trim()).find(s => s.startsWith('ssd_session=')).slice(12);
          db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(cookie));
          return response(res, 200, { signed_out: true }, { 'Set-Cookie': 'ssd_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
        }
        if (path === '/api/buildings' && req.method === 'GET') return response(res, 200, { buildings: db.prepare('SELECT id,name,plan_type FROM buildings WHERE client_id=?').all(user.client_id) });
        if (path === '/api/rooms' && req.method === 'GET') {
          const building = buildingFor(url.searchParams.get('building_id'), user);
          const rooms = db.prepare('SELECT * FROM rooms WHERE building_id=?').all(building.id).map(r => ({ ...r, restricted: Boolean(r.restricted), sensors: db.prepare('SELECT * FROM sensors WHERE room_id=?').all(r.id) }));
          return response(res, 200, { rooms });
        }
        if (path === '/api/rooms' && req.method === 'POST') {
          const b = await readJSON(req), building = buildingFor(b.building_id, user), g = geometry(b);
          const name = text(b.name, 'name');
          requireValue(Number.isInteger(b.capacity) && b.capacity >= 1 && b.capacity <= 100_000 && typeof b.restricted === 'boolean', 'Supply a positive capacity and a restriction setting.');
          const id = randomUUID();
          db.prepare('INSERT INTO rooms VALUES (?,?,?,?,?,?,?,?,?)').run(id, building.id, name, b.capacity, Number(b.restricted), g.x, g.y, g.width, g.height);
          return response(res, 201, { room: { ...db.prepare('SELECT * FROM rooms WHERE id=?').get(id), restricted: b.restricted, sensors: [] } });
        }
        if (path.startsWith('/api/rooms/') && req.method === 'PATCH') {
          const room = roomFor(path.split('/').pop(), user), b = await readJSON(req), g = geometry(b);
          requireValue(Number.isInteger(b.capacity) && b.capacity >= 1 && b.capacity <= 100_000 && typeof b.restricted === 'boolean', 'Supply a positive capacity and a restriction setting.');
          db.prepare('UPDATE rooms SET name=?,capacity=?,restricted=?,x=?,y=?,width=?,height=? WHERE id=?').run(text(b.name, 'name'), b.capacity, Number(b.restricted), g.x, g.y, g.width, g.height, room.id);
          return response(res, 200, { saved: true });
        }
        if (path === '/api/sensors' && req.method === 'POST') {
          const b = await readJSON(req), room = roomFor(b.room_id, user);
          requireValue(['presence', 'thermal', 'optical', 'fused'].includes(b.type), 'Select a supported sensor type.');
          const id = randomUUID();
          db.prepare('INSERT INTO sensors VALUES (?,?,?,?,?,?)').run(id, room.id, text(b.name, 'name'), b.type, normalized(b.x, 'x'), normalized(b.y, 'y'));
          return response(res, 201, { sensor: db.prepare('SELECT * FROM sensors WHERE id=?').get(id) });
        }
        if (path.startsWith('/api/sensors/') && req.method === 'PATCH') {
          const sensor = db.prepare('SELECT sensors.* FROM sensors JOIN rooms ON rooms.id=sensors.room_id JOIN buildings ON buildings.id=rooms.building_id WHERE sensors.id=? AND buildings.client_id=?').get(path.split('/').pop(), user.client_id);
          requireValue(sensor, 'Sensor not found.', 404);
          const b = await readJSON(req);
          db.prepare('UPDATE sensors SET x=?,y=? WHERE id=?').run(normalized(b.x, 'x'), normalized(b.y, 'y'), sensor.id);
          return response(res, 200, { saved: true });
        }
        if (path === '/api/floor-plan' && req.method === 'GET') {
          const building = buildingFor(url.searchParams.get('building_id'), user);
          const file = db.prepare('SELECT plan,plan_type FROM buildings WHERE id=?').get(building.id);
          requireValue(file.plan, 'No floor plan uploaded.', 404);
          res.writeHead(200, { 'Content-Type': file.plan_type, 'Cache-Control': 'no-store' });
          return res.end(Buffer.from(file.plan));
        }
        if (path === '/api/floor-plan' && req.method === 'POST') {
          const b = await readJSON(req), building = buildingFor(b.building_id, user);
          requireValue(typeof b.data === 'string' && ['image/png', 'image/jpeg'].includes(b.type), 'Upload a PNG or JPG floor plan.');
          const file = Buffer.from(b.data, 'base64');
          requireValue(file.length > 0 && file.length <= 5_000_000, 'Floor plans must be under 5 MB.');
          const valid = b.type === 'image/png' ? file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) : file[0] === 255 && file[1] === 216 && file[2] === 255;
          requireValue(valid, 'The file contents do not match the image type.');
          db.prepare('UPDATE buildings SET plan=?,plan_type=? WHERE id=?').run(file, b.type, building.id);
          return response(res, 200, { uploaded: true });
        }
        if (path === '/api/dashboard' && req.method === 'GET') {
          const building = buildingFor(url.searchParams.get('building_id'), user), source = url.searchParams.get('source') || 'demo';
          requireValue(['demo', 'physical', 'isaac_sim'].includes(source), 'Unknown data source.');
          requireValue(source !== 'demo' || demoEnabled, 'Demo data is disabled.', 403);
          const rooms = db.prepare('SELECT * FROM rooms WHERE building_id=?').all(building.id);
          const enriched = rooms.map(room => {
            const latest = db.prepare('SELECT * FROM readings WHERE room_id=? AND source=? ORDER BY captured_at DESC,id DESC LIMIT 1').get(room.id, source);
            const heat = db.prepare("SELECT COALESCE(SUM(CASE WHEN present THEN duration_seconds ELSE 0 END),0) AS occupied_seconds,COALESCE(SUM(duration_seconds),0) AS observed_seconds,COALESCE(SUM(CASE WHEN event_type='entry' THEN 1 ELSE 0 END),0) AS entries FROM readings WHERE room_id=? AND source=? AND captured_at>=?").get(room.id, source, new Date(Date.now() - 86_400_000).toISOString());
            const age = latest ? Math.max(0, Math.floor((Date.now() - Date.parse(latest.captured_at)) / 1000)) : null;
            return { ...room, restricted: Boolean(room.restricted), latest: latest ? { ...latest, present: Boolean(latest.present), calibrated: Boolean(latest.calibrated), positions: JSON.parse(latest.positions), age_seconds: age, stale: age > 60 } : null, heatmap: { occupied_minutes: heat.occupied_seconds / 60, observed_minutes: heat.observed_seconds / 60, occupied_fraction: heat.observed_seconds ? heat.occupied_seconds / heat.observed_seconds : null, entry_events: heat.entries } };
          });
          const selected = url.searchParams.get('room_id') || rooms[0]?.id;
          if (selected) requireValue(rooms.some(r => r.id === selected), 'Room not found.', 404);
          const history = selected ? db.prepare('SELECT captured_at,count FROM readings WHERE room_id=? AND source=? ORDER BY captured_at DESC,id DESC LIMIT 50000').all(selected, source).reverse() : [];
          const alerts = db.prepare('SELECT alerts.*,rooms.name AS room_name FROM alerts JOIN rooms ON rooms.id=alerts.room_id WHERE rooms.building_id=? AND alerts.source=? ORDER BY detected_at DESC LIMIT 100').all(building.id, source);
          return response(res, 200, { building, source, rooms: enriched, selected_room_id: selected || null, forecast: forecast(history), alerts, updated_at: now() });
        }
        if (path.startsWith('/api/alerts/') && req.method === 'PATCH') {
          const alert = db.prepare('SELECT alerts.id FROM alerts JOIN rooms ON rooms.id=alerts.room_id JOIN buildings ON buildings.id=rooms.building_id WHERE alerts.id=? AND buildings.client_id=?').get(path.split('/').pop(), user.client_id);
          requireValue(alert, 'Alert not found.', 404);
          db.prepare('UPDATE alerts SET acknowledged_at=COALESCE(acknowledged_at,?) WHERE id=?').run(now(), alert.id);
          return response(res, 200, { acknowledged: true });
        }
        if (path === '/api/demo/step' && req.method === 'POST') {
          requireValue(demoEnabled, 'Demo mode is disabled.', 403);
          const b = await readJSON(req), building = buildingFor(b.building_id, user);
          const step = (demoSteps.get(user.client_id) || 0) + 1;
          demoSteps.set(user.client_id, step);
          const rooms = db.prepare('SELECT rooms.*,sensors.id AS sensor_id FROM rooms LEFT JOIN sensors ON sensors.room_id=rooms.id WHERE rooms.building_id=? GROUP BY rooms.id').all(building.id);
          const restrictedRoom = rooms.find(r => r.restricted && r.sensor_id);
          for (const [i, room] of rooms.entries()) {
            if (!room.sensor_id) continue;
            const count = room.restricted ? (step % 6 === 2 && room.id === restrictedRoom?.id ? 1 : 0) : Math.max(0, Math.min(room.capacity, Math.round(room.capacity * (0.24 + 0.15 * Math.sin(step * 0.7 + i)))));
            const positions = Array.from({ length: count }, (_, n) => ({ x: 0.18 + ((n * 0.13 + step * 0.014) % 0.65), y: 0.24 + ((n * 0.19) % 0.58) }));
            insertReading(db, user.client_id, { event_id: randomUUID(), room_id: room.id, sensor_id: room.sensor_id, source: 'demo', captured_at: now(), present: count > 0, count, confidence: 0.82, calibrated: false, lower_count: Math.max(0, count - 2), upper_count: count + 2, positions, duration_seconds: 5, event_type: 'reading' });
          }
          return response(res, 200, { advanced: true });
        }
        throw new APIError(404, 'Endpoint not found.');
      }
      requireValue(['GET', 'HEAD'].includes(req.method), 'Method not allowed.', 405);
      const decoded = decodeURIComponent(path === '/' ? '/index.html' : path);
      const filename = resolve(root, 'public', `.${decoded}`), publicRoot = resolve(root, 'public');
      requireValue(filename.startsWith(publicRoot + sep) && existsSync(filename), 'File not found.', 404);
      const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
      const type = Object.entries(types).find(([ext]) => filename.endsWith(ext))?.[1];
      requireValue(type, 'File not found.', 404);
      const file = readFileSync(filename);
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : file);
    } catch (error) {
      const status = error.status || (error instanceof URIError || error instanceof SyntaxError ? 400 : 500);
      if (status === 500) console.error('Request failed:', error.message);
      response(res, status, { error: status === 500 ? 'The request could not be completed.' : error.message });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return { server, db };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, db } = createApplication();
  const host = process.env.SSD_HOST || '127.0.0.1', port = Number(process.env.SSD_PORT || 8080);
  server.listen(port, host, () => console.log(`Sixth Sense Detection: http://${host}:${port}\nCreate your first client account in the browser. Data stays in the local data directory.`));
  process.on('SIGINT', () => server.close(() => { db.close(); process.exit(0); }));
}
