import { SENSOR_TYPES, clusterPayload, clusterVersion, roomsWithClusters } from './clusters.mjs';
const state = { user: null, csrf: '', building: null, rooms: [], clusters: [], selectedCluster: '', clusterCredential: null, dashboard: null, source: 'isaacsim', selected: '', selectedSensor: '', view: 'overview', offline: false, demoEnabled: false };
const app = document.querySelector('#app');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  plan: '<path d="M3 3h18v18H3zM3 12h9m0-9v18m0-9h9"/>',
  alert: '<path d="m12 3 10 18H2L12 3zM12 9v5m0 3h.01"/>',
  chart: '<path d="M3 3v18h18M6 15l5-5 4 3 6-7"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m3 10v-3a6 6 0 0 0-3-5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3"/>',
  check: '<path d="m5 12 4 4L19 6"/><circle cx="12" cy="12" r="10"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  sensor: '<circle cx="12" cy="12" r="2"/><path d="M7 7a7 7 0 0 0 0 10m10-10a7 7 0 0 1 0 10M3 3a13 13 0 0 0 0 18M21 3a13 13 0 0 1 0 18"/>',
  refresh: '<path d="M21 7v5h-5M3 17v-5h5M4 8a8 8 0 0 1 14-3l3 7M3 12l3 7a8 8 0 0 0 14-3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.grid}</svg>`;
const num = (value, digits = 0) => value == null ? '—' : Number(value).toFixed(digits);
const time = value => value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
const dateTime = value => new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function toast(message) {
  const el = document.querySelector('#toast');
  el.textContent = message; el.classList.add('visible');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('visible'), 4000);
}
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(state.csrf ? { 'X-CSRF-Token': state.csrf } : {}), ...options.headers } });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401 && state.user) { state.user = null; state.clusterCredential = null; clearInterval(pollTimer); renderLogin(false); }
    throw new Error(body.error || 'The request could not be completed.');
  }
  return body;
}
const mutation = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });
let pollTimer, toolsLifecycle, refreshSequence = 0;

// Absolute clockwise heading: 0 = up, 90 = right, 180 = down, 270 = left.
function sensorRotation(value) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') throw new Error('Enter a rotation from 0 up to, but not including, 360 degrees.');
  const angle = Number(value);
  if (!Number.isFinite(angle) || angle < 0 || angle >= 360) throw new Error('Enter a rotation from 0 up to, but not including, 360 degrees.');
  return angle;
}

function renderLogin(setup) {
  app.innerHTML = `<div class="setup-layout"><div class="login-brand-panel"><div class="brand"><img src="/favicon.svg" alt=""><span>Sixth Sense<br>Detection</span></div><div><h1>A clearer view of<br>your spaces.</h1><p>Monitor room occupancy, understand daily patterns, and keep restricted areas in view.</p><div class="login-products"><div>${icon('plan')} Room activity heatmaps</div><div>${icon('chart')} Occupancy forecasts</div><div>${icon('people')} Current occupancy and confidence</div><div>${icon('alert')} Restricted-room alerts</div></div></div><div class="login-bottom">Local occupancy monitoring · Capstone prototype</div></div><div class="login-form-panel"><form class="login-form" id="login-form"><div><h2>${setup ? 'Set up your workspace' : 'Welcome back'}</h2><p class="intro">${setup ? 'Create the first client account on this computer.' : 'Sign in to your building dashboard.'}</p></div>${setup ? '<div class="field"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" maxlength="100" required></div><div class="field"><label for="building_name">Building name</label><input id="building_name" name="building_name" value="Sample building" maxlength="100" required></div>' : ''}<div class="field"><label for="email">Email address</label><input type="email" id="email" name="email" autocomplete="username" required></div><div class="field"><label for="password">Password${setup ? ' · at least 12 characters' : ''}</label><input type="password" id="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" minlength="${setup ? 12 : 1}" maxlength="256" required></div><div class="form-error" role="alert" id="login-error"></div><button class="button primary" type="submit">${setup ? 'Create workspace' : 'Sign in'}</button><p class="muted small">${setup ? (state.demoEnabled ? 'Your workspace starts with six sample rooms and clearly labeled demo data.' : 'Your workspace starts empty. Add rooms and clusters in the floor-plan editor.') : 'Ask your workspace administrator if you need an account.'}</p></form></div></div>`;
  document.querySelector('#login-form').addEventListener('submit', async e => {
    e.preventDefault(); const button = e.target.querySelector('button'); button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(e.target));
      const session = await mutation(setup ? '/api/setup' : '/api/login', data);
      state.user = session.user; state.csrf = session.csrf;
      await enterWorkspace();
    } catch (error) { document.querySelector('#login-error').textContent = error.message; button.disabled = false; }
  });
}

function navView() { const v = location.hash.slice(1); return ['overview', 'floor-plan', 'alerts', 'validation'].includes(v) ? v : 'overview'; }
function renderShell() {
  const open = state.dashboard?.alerts.filter(a => !a.acknowledged_at).length || 0;
  app.innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><img src="/favicon.svg" alt=""><span>Sixth Sense<br>Detection<span>ROOM MONITORING</span></span></div><nav class="nav" aria-label="Main navigation">${[['overview', 'grid', 'Overview'], ['floor-plan', 'plan', 'Floor plan'], ['alerts', 'alert', 'Alerts'], ['validation', 'check', 'Validation']].map(([id, glyph, name]) => `<a href="#${id}" class="${state.view === id ? 'active' : ''}" ${state.view === id ? 'aria-current="page"' : ''}>${icon(glyph)}${name}${id === 'alerts' && open ? `<span class="badge orange">${open}</span>` : ''}</a>`).join('')}</nav><div class="side-label">WORKSPACE</div><div class="side-building">${esc(state.building?.name)}<small>${state.rooms.length} rooms configured</small></div><div class="sidebar-bottom"><div class="account"><div class="avatar">${esc(state.user.name.split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase())}</div><div><div class="account-name">${esc(state.user.name)}</div><div class="small muted">Client workspace</div></div></div><button id="sign-out">Sign out</button></div></aside><main class="workspace"><header class="topbar"><div class="breadcrumbs">${esc(state.building?.name)} &nbsp; / &nbsp; <strong>${{ overview: 'Overview', 'floor-plan': 'Floor plan', alerts: 'Alerts', validation: 'Validation' }[state.view]}</strong></div><div class="toolbar"><label class="sr-only" for="data-source">Data source</label><select id="data-source">${[...(state.demoEnabled ? [['demo', 'Demo data']] : []), ['physical', 'Physical sensors'], ['isaacsim', 'Isaac Sim']].map(([id, name]) => `<option value="${id}" ${state.source === id ? 'selected' : ''}>${name}</option>`).join('')}</select><span class="badge ${state.offline ? 'orange' : state.source === 'demo' ? 'demo' : 'outline'}">${state.offline ? 'Connection lost' : state.source === 'demo' ? 'Prototype' : 'Sensor feed'}</span><button class="button small" id="refresh" aria-label="Refresh dashboard">${icon('refresh')}</button><button class="button small mobile-sign-out" id="mobile-sign-out">Sign out</button></div></header><div class="page" id="page"></div></main></div>`;
  const signOut = async () => { try { await mutation('/api/logout', {}); clearInterval(pollTimer); toolsLifecycle?.abort(); state.user = null; state.clusterCredential = null; renderLogin(false); } catch (e) { toast(e.message); } };
  document.querySelector('#sign-out').onclick = signOut;
  document.querySelector('#mobile-sign-out').onclick = signOut;
  document.querySelector('#data-source').onchange = async e => { state.source = e.target.value; await refresh(); };
  document.querySelector('#refresh').onclick = () => refresh(true);
  renderPage();
}

function sourceNotice() {
  if (state.offline) return `<div class="info-strip">${icon('alert')}Connection lost. Occupancy is unknown until the connection returns. Last received ${time(state.dashboard?.updated_at)}.</div>`;
  return state.source === 'demo' ? `<div class="info-strip">${icon('info')}Demo data is synthetic. Sensor confidence and current count ranges are illustrative; forecast results are computed from sample history.</div>` : '';
}
function selectedRoom() { return state.dashboard?.rooms.find(r => r.id === state.selected); }
function roomPicker() { return `<label class="sr-only" for="room-picker">Selected room</label><select id="room-picker">${(state.dashboard?.rooms || []).map(r => `<option value="${esc(r.id)}" ${r.id === state.selected ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`; }
// The API stores Isaac-aligned physical meters. Older demo rooms used 0..1 coordinates.
// Convert physical room center / dimensions to map percentages only for display.
function metricFloor() {
  return state.rooms.some(r => Math.abs(r.x) > 1 || Math.abs(r.y) > 1 || r.width > 1 || r.length > 1);
}
function physicalBuilding() {
  return { width: Number(state.building?.width || 1), length: Number(state.building?.length || 1) };
}
function clamp(value, lo, hi) { return Math.max(lo, Math.min(hi, value)); }
function mapRoomPosition(room) {
  if (!metricFloor()) return { left: room.x * 100, top: room.y * 100, width: room.width * 100, height: room.height * 100 };
  const b = physicalBuilding();
  return {
    left: 100 * (room.x - room.width / 2 + b.width / 2) / b.width,
    top: 100 * (b.length / 2 - room.y - room.length / 2) / b.length,
    width: 100 * room.width / b.width,
    height: 100 * room.length / b.length,
  };
}
function mapSensorPosition(sensor, room) {
  if (!metricFloor()) return { left: sensor.x * 100, top: sensor.y * 100 };
  // Display-only clamp: a few captured sensor origins are just beyond a measured
  // room boundary. Never write the clamped display positions to the database.
  const left = 100 * (sensor.x - room.x + room.width / 2) / room.width;
  const top = 100 * (room.y + room.length / 2 - sensor.y) / room.length;
  return { left: clamp(left, 3, 97), top: clamp(top, 3, 97) };
}
function mapRoomStyle(room) {
  const pos = mapRoomPosition(room);
  return `left:${pos.left}%;top:${pos.top}%;width:${pos.width}%;height:${pos.height}%`;
}
function mapSensorStyle(sensor, room) {
  const pos = mapSensorPosition(sensor, room);
  const dx = sensor.type === 'thermal' ? -15 : sensor.type === 'husky' ? 15 : 0;
  const dy = sensor.type === 'mmwave' ? -12 : 10;
  return `left:${pos.left}%;top:${pos.top}%;transform:translate(-50%,-50%) translate(${dx}px,${dy}px);--sensor-rotation:${sensor.rotation ?? 0}deg`;
}
function withinRoomToWorld(sensor, room) {
  return {
    ...sensor,
    x: room.x - room.width / 2 + Number(sensor.x) * room.width,
    y: room.y + room.length / 2 - Number(sensor.y) * room.length,
  };
}
function localPosition(sensor, room) {
  if (!metricFloor() || !room) return { x: sensor.x, y: sensor.y };
  return {
    x: clamp((sensor.x - room.x + room.width / 2) / room.width, 0, 1),
    y: clamp((room.y + room.length / 2 - sensor.y) / room.length, 0, 1),
  };
}
function toServerClusterPayload(payload, room, existingSensors = []) {
  return {
    ...payload,
    sensors: payload.sensors.map(sensor => {
      const existing = existingSensors.find(s => s.type === sensor.type);
      const transformed = metricFloor() ? withinRoomToWorld(sensor, room) : sensor;
      return { ...transformed, z: Number(existing?.z ?? 2.4), pitch: Number(existing?.pitch ?? 0) };
    }),
  };
}

function mapHTML(editing = false) {
  const rooms = editing ? state.rooms : state.dashboard?.rooms || [];
  return `<div class="floor-map" id="floor-map" aria-label="Building floor plan">${state.building?.plan_type ? `<img class="floor-background" src="/api/floor-plan?building_id=${encodeURIComponent(state.building.id)}&v=${state.planVersion || 0}" alt="Uploaded building floor plan">` : ''}${rooms.map(r => {
    const heat = r.heatmap?.occupied_fraction;
    const available = !state.offline && r.latest && !r.latest.stale;
    const color = editing ? '#e7f1efdd' : heat == null ? '#eff2f3' : `hsl(160, 32%, ${94 - heat * 32}%)`;
    const label = editing ? `${r.capacity} capacity` : !available ? 'Unknown' : r.latest.count == null ? (r.latest.present ? 'Occupied' : 'Empty') : `${r.latest.count} ${r.latest.count === 1 ? 'person' : 'people'}`;
    return `<div role="button" tabindex="0" aria-label="${esc(r.name)}, ${esc(label)}${r.restricted ? ', restricted' : ''}" data-room="${esc(r.id)}" class="room ${r.restricted ? 'restricted' : ''} ${r.id === state.selected ? 'selected' : ''} ${!editing && !available ? 'unknown' : ''}" style="${mapRoomStyle(r)};background-color:${color}"><div class="room-meta"><span class="room-name">${esc(r.name)}</span>${r.restricted ? `<span class="lock">${icon('lock')}</span>` : ''}</div><span class="room-count">${esc(label)}</span>${editing ? `${r.sensors.map(s => `<button class="sensor-marker ${s.id === state.selectedSensor ? 'selected' : ''}" data-sensor="${esc(s.id)}" title="${esc(state.clusters.find(c => c.id === s.cluster_id)?.cluster_identifier || 'Sensor')} · ${esc(s.type)}" style="${mapSensorStyle(s, r)}" aria-label="Move ${esc(s.name)}; heading ${s.rotation ?? 0} degrees"><span class="sensor-direction" aria-hidden="true">↑</span></button>`).join('')}<span class="resize" data-resize="true" aria-hidden="true">⌟</span>` : ''}</div>`;
  }).join('')}</div>`;
}
function chartHTML() {
  const slots = state.dashboard?.forecast.slots || [];
  if (!slots.some(s => s.expected != null)) return `<div class="empty-state">${icon('chart')}Collect at least three days of headcount data for each hour to begin forecasting.</div>`;
  const max = Math.max(4, ...slots.map(s => s.upper ?? 0));
  const x = h => 42 + h / 23 * 425, y = count => 206 - count / max * 166;
  const available = slots.filter(s => s.expected != null);
  const segments = []; let segment = [];
  for (const s of slots) { if (s.expected == null) { if (segment.length) segments.push(segment); segment = []; } else segment.push(s); }
  if (segment.length) segments.push(segment);
  const paths = segments.map(points => {
    const line = points.map((s, i) => `${i ? 'L' : 'M'}${x(s.hour).toFixed(1)},${y(s.expected).toFixed(1)}`).join(' ');
    const band = [...points.map((s, i) => `${i ? 'L' : 'M'}${x(s.hour).toFixed(1)},${y(s.upper).toFixed(1)}`), ...[...points].reverse().map(s => `L${x(s.hour).toFixed(1)},${y(s.lower).toFixed(1)}`)].join(' ') + ' Z';
    return `<path class="confidence-band" d="${band}"/><path class="forecast-line" d="${line}"/>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 495 247" role="img" aria-label="Next-day predicted hourly headcount in UTC with an approximate 95 percent prediction interval">${Array.from({ length: 5 }, (_, i) => `<line class="gridline" x1="42" x2="467" y1="${y(max * i / 4)}" y2="${y(max * i / 4)}"/><text x="31" y="${y(max * i / 4) + 4}" text-anchor="end">${Math.round(max * i / 4)}</text>`).join('')}${paths}${[0, 6, 12, 18, 23].map(h => `<text x="${x(h)}" y="231" text-anchor="middle">${String(h).padStart(2, '0')}:00</text>`).join('')}${available.map(s => `<circle cx="${x(s.hour)}" cy="${y(s.expected)}" r="3" fill="#087b74"><title>${s.hour}:00 UTC · ${num(s.expected, 1)} people · range ${num(s.lower, 1)}–${num(s.upper, 1)}</title></circle>`).join('')}</svg><div class="chart-caption"><span><i></i>Predicted headcount</span><span><i class="band"></i>95% prediction interval</span></div>`;
}
function stat(title, value, unit, note, glyph, warn = false) { return `<div class="stat"><div class="stat-heading">${title}<span class="stat-icon">${icon(glyph)}</span></div><div class="stat-number">${value}<small>${unit}</small></div><div class="stat-note ${warn ? 'warn' : ''}">${note}</div></div>`; }
function alertHTML(alert) {
  return `<div class="alert-item"><div class="alert-symbol">${icon('alert')}</div><div class="details"><h3>${esc(alert.room_name)}</h3><p>${esc(alert.message)}</p><div class="time">${esc(dateTime(alert.detected_at))} · ${state.source === 'demo' ? 'Demo event' : 'Sensor event'}</div><div class="alert-actions">${alert.acknowledged_at ? '<span class="badge gray">Acknowledged</span>' : `<button class="text-button" data-ack="${esc(alert.id)}">Acknowledge</button>`}</div></div><span class="badge ${alert.acknowledged_at ? 'gray' : 'orange'}">${alert.acknowledged_at ? 'Closed' : 'Open'}</span></div>`;
}
function roomTable() {
  return `<div class="table-wrap"><table><thead><tr><th>Room</th><th>Occupancy</th><th>Count</th><th>Confidence</th></tr></thead><tbody>${state.dashboard.rooms.map(r => {
    const l = !state.offline && r.latest && !r.latest.stale ? r.latest : null;
    return `<tr><td><button class="room-link room-table-name" data-room-select="${esc(r.id)}">${esc(r.name)}${r.restricted ? icon('lock') : ''}</button></td><td><span class="status-pill ${!l ? 'unknown' : !l.present ? 'empty' : ''}">${!l ? 'Unknown' : l.present ? 'Occupied' : 'Empty'}</span></td><td>${l?.count == null ? '—' : l.count}</td><td class="confidence-cell">${l?.confidence == null ? 'Not supplied' : `${num(l.confidence * 100)}%${l.calibrated ? '' : ' · uncalibrated'}`}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function renderOverview() {
  const d = state.dashboard, room = selectedRoom(), latest = !state.offline && room?.latest && !room.latest.stale ? room.latest : null;
  const peak = d.forecast.slots.filter(s => s.expected != null).sort((a, b) => b.expected - a.expected)[0];
  const open = d.alerts.filter(a => !a.acknowledged_at);
  document.querySelector('#page').innerHTML = `<div class="page-title"><div><h1>Room monitoring</h1><p>Occupancy, activity, and alerts across your building.</p></div><span class="badge outline">Refreshes every 5 seconds</span></div>${sourceNotice()}<div class="stats">${stat('Current occupancy', latest ? latest.count == null ? (latest.present ? 'Yes' : '0') : latest.count : '—', latest?.count != null ? 'people' : '', latest ? latest.lower_count != null ? `Count range ${latest.lower_count}–${latest.upper_count} · ${latest.calibrated ? 'provided by sensor model' : 'uncalibrated'}` : (latest.count == null ? 'Headcount unavailable' : 'No count interval supplied') : 'Awaiting current readings', 'people')}${stat('Sensor confidence', latest?.confidence == null ? '—' : num(latest.confidence * 100), latest?.confidence == null ? '' : '%', latest?.confidence == null ? 'No confidence value supplied' : latest.calibrated ? 'Calibrated by upstream model' : 'Illustrative / uncalibrated score', 'target')}${stat('Next-day peak', peak ? num(peak.expected, 1) : '—', 'people', peak ? `${String(peak.hour).padStart(2, '0')}:00 UTC · ${esc(d.forecast.target_date)}` : 'More historical data needed', 'chart')}${stat('Open alerts', open.length, '', `${d.rooms.filter(r => r.restricted).length} rooms marked restricted`, 'alert', open.length > 0)}</div><div class="main-grid"><section class="card"><div class="card-head"><div><h2>Room activity heatmap</h2><p>Occupied time / observed time · past 24 hours</p></div><span class="badge outline">${d.rooms.length} rooms</span></div><div class="card-body">${mapHTML()}<div class="map-key"><span class="key-item">${icon('lock')}Restricted room</span><div class="legend"><span>Less</span><span class="legend-bar"></span><span>More</span></div></div></div><div class="card-foot"><span>${d.rooms.reduce((n, r) => n + r.heatmap.entry_events, 0)} recorded entry events</span><a href="#floor-plan">Edit floor plan</a></div></section><section class="card"><div class="card-head"><div><h2>Occupancy forecast</h2><p>Next-day headcount · UTC</p></div>${roomPicker()}</div><div class="card-body">${chartHTML()}<div class="prediction-note">${icon('info')}<span>${d.forecast.holdout_mae == null ? 'Prediction confidence needs more historical data.' : `Historical test error: ${num(d.forecast.holdout_mae, 1)} people MAE${state.source === 'demo' ? ' on synthetic data' : ''}. Prediction intervals reflect model uncertainty.`}</span></div></div></section></div><div class="main-grid"><section class="card"><div class="card-head"><div><h2>Current room occupancy</h2><p>Readings older than 60 seconds are marked unknown.</p></div></div>${roomTable()}</section><section class="card"><div class="card-head"><div><h2>Restricted-room alerts</h2><p>Review occupancy detected in restricted areas.</p></div><a href="#alerts" class="text-button">View all</a></div>${d.alerts.length ? d.alerts.slice(0, 3).map(alertHTML).join('') : `<div class="empty-state">${icon('check')}No restricted-room alerts for this data source.</div>`}<div class="card-foot"><span>Alerts are saved until acknowledged.</span></div></section></div><div class="footer-note"><span>${state.source === 'demo' ? 'Synthetic data · Not yet validated against real sensors' : 'Sensor estimates · Validate against independent ground truth'}</span><span>Last refreshed ${time(d.updated_at)}</span></div>`;
  bindDashboard();
}
function bindDashboard() {
  document.querySelector('#room-picker')?.addEventListener('change', async e => { state.selected = e.target.value; await refresh(); });

  for (const el of document.querySelectorAll('[data-room-select]')) el.onclick = async () => { state.selected = el.dataset.roomSelect; await refresh(); };
  for (const el of document.querySelectorAll('#floor-map [data-room]')) {
    const select = async () => { state.selected = el.dataset.room; await refresh(); };
    el.onclick = select; el.onkeydown = e => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); select(); } };
  }
  bindAlerts();
}
function bindAlerts() { for (const el of document.querySelectorAll('[data-ack]')) el.onclick = async () => { try { await mutation(`/api/alerts/${el.dataset.ack}`, {}, 'PATCH'); await refresh(); toast('Alert acknowledged'); } catch (error) { toast(error.message); } }; }
function renderAlerts() {
  const d = state.dashboard;
  document.querySelector('#page').innerHTML = `<div class="page-title"><div><h1>Restricted-room alerts</h1><p>Entry detection and saved alert history.</p></div><span class="badge ${d.alerts.some(a => !a.acknowledged_at) ? 'orange' : 'teal'}">${d.alerts.filter(a => !a.acknowledged_at).length} open</span></div>${sourceNotice()}<section class="card"><div class="card-head"><div><h2>Alert history</h2><p>Anonymous occupancy sensors detect presence; they do not identify a person's access permissions.</p></div></div>${d.alerts.length ? d.alerts.map(alertHTML).join('') : `<div class="empty-state">${icon('check')}No alerts yet. An entry into a restricted room will appear here.</div>`}</section>`;
  bindAlerts();
}
function renderValidation() {
  const f = state.dashboard.forecast;
  const targets = [['Presence detection', '≥90% accuracy', 'Awaiting paired ground truth'], ['Headcount estimate', 'Count error + interval coverage', 'Awaiting paired ground truth'], ['Room activity heatmap', 'Compare observed activity totals', 'Awaiting matched movement logs'], ['Occupancy forecast', 'Chronological test error', f.holdout_mae == null ? 'Insufficient data' : `${num(f.holdout_mae, 2)} people MAE${state.source === 'demo' ? ' · synthetic' : ''}`], ['Restricted-room alerts', '≤2 minutes; report missed/false events', 'Awaiting timed entry trials'], ['Disconnected sensors', 'Report within 60 seconds', 'Stale-reading behavior implemented']];
  document.querySelector('#page').innerHTML = `<div class="page-title"><div><h1>Validation & accountability</h1><p>Keep measured results separate from design targets.</p></div><span class="badge demo">Physical validation pending</span></div>${sourceNotice()}<div class="validation-grid"><section class="card metric-card"><h2>Forecast test error</h2><div class="metric-value">${num(f.holdout_mae, 2)}<small class="muted"> people</small></div><p>Mean absolute error on the latest 20% of historical days.</p></section><section class="card metric-card"><h2>Interval coverage</h2><div class="metric-value">${f.interval_coverage == null ? '—' : num(f.interval_coverage * 100, 1) + '%'}</div><p>Held-out values within the nominal 95% prediction interval.</p></section><section class="card metric-card"><h2>Held-out observations</h2><div class="metric-value">${f.evaluated_samples}</div><p>${state.source === 'demo' ? 'Synthetic samples. This is not real-world accuracy.' : 'Sensor-derived samples. Independent ground truth is still required.'}</p></section></div><section class="card"><div class="card-head"><div><h2>Acceptance checks</h2><p>Targets follow the prototype proposal; confirm final thresholds with the team.</p></div></div><div class="table-wrap"><table><thead><tr><th>Output / behavior</th><th>Target or test</th><th>Current result</th></tr></thead><tbody>${targets.map(row => `<tr>${row.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><div class="validation-copy"><p><strong>Confidence is not accuracy.</strong> Current sensor confidence and count bounds are provided by the upstream occupancy model. Uncalibrated values remain labeled.</p><p><strong>Ground truth stays separate.</strong> Compare Isaac Sim's true occupant counts and movements with the same pipeline used by physical sensors. Verify the simulator against a real room before treating its results as real-world evidence.</p><p><strong>Forecast assumptions.</strong> Separate hourly linear models use elapsed days as the predictor. Intervals assume approximately independent residuals and a stable pattern. Negative count bounds are clipped at zero. All hour labels use UTC in this skeleton.</p></div></section>`;
}

async function addRoom(x = 0.35, y = 0.35) {
  let geometry;
  if (metricFloor()) {
    const b = physicalBuilding();
    const width = Math.min(3.0, b.width * 0.18), length = Math.min(3.0, b.length * 0.25);
    geometry = {
      x: clamp((x - 0.5) * b.width, -b.width / 2 + width / 2, b.width / 2 - width / 2),
      y: clamp((0.5 - y) * b.length, -b.length / 2 + length / 2, b.length / 2 - length / 2),
      width, length, height: 3.0,
    };
  } else {
    geometry = { x: clamp(x, 0, 0.76), y: clamp(y, 0, 0.72), width: 0.24, length: 0.28, height: 3.0 };
  }
  const data = await mutation('/api/rooms', { building_id: state.building.id, name: 'New room', capacity: 10, restricted: false, ...geometry });
  state.selected = data.room.id; state.selectedSensor = ''; await refresh(); toast('Room created. Drag it into position and edit its details.');
}
async function saveRoom(room) {
  return mutation(`/api/rooms/${room.id}`, {
    name: room.name, capacity: Number(room.capacity), restricted: Boolean(room.restricted),
    x: Number(room.x), y: Number(room.y), width: Number(room.width),
    length: Number(room.length), height: Number(room.height),
  }, 'PATCH');
}
function renderEditor() {
  document.querySelector('#page').innerHTML = `<div class="page-title"><div><h1>Floor plan</h1><p>Arrange rooms and configure clusters with their sensors.</p></div><div class="toolbar"><label class="button" for="plan-file">${icon('upload')}Upload floor plan</label><input type="file" id="plan-file" accept="image/png,image/jpeg" class="sr-only"><button class="button primary" id="add-room" draggable="true">${icon('plus')}Add room</button></div></div><div class="editor-grid"><section class="card editor"><div class="card-head"><div><h2>${esc(state.building.name)}</h2><p>${state.rooms.length} rooms · ${state.rooms.reduce((n, r) => n + r.sensors.length, 0)} sensor markers</p></div></div><div class="card-body">${mapHTML(true)}<p class="editor-hint">Drag “Add room” onto the plan, or click it. Drag rooms and sensor markers to move them. Use a room's lower-right corner to resize.</p></div><div class="card-foot"><span>Positions are saved automatically.</span><span>PNG / JPG · up to 5 MB</span></div></section><section class="card" id="editor-panel"></section></div>`;
  editorPanel();
  document.querySelector('#add-room').onclick = () => addRoom().catch(e => toast(e.message));
  document.querySelector('#add-room').ondragstart = e => { e.dataTransfer.setData('text/plain', 'new-room'); e.dataTransfer.effectAllowed = 'copy'; };
  const map = document.querySelector('#floor-map');
  map.ondragover = e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
  map.ondrop = e => { e.preventDefault(); if (e.dataTransfer.getData('text/plain') === 'new-room') { const rect = map.getBoundingClientRect(); addRoom((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height).catch(error => toast(error.message)); } };
  document.querySelector('#plan-file').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 5_000_000 || !['image/png', 'image/jpeg'].includes(file.type)) return toast('Choose a PNG or JPG under 5 MB.');
    const image = new Image(), objectURL = URL.createObjectURL(file);
    try { image.src = objectURL; await image.decode(); } catch { URL.revokeObjectURL(objectURL); return toast('This image could not be opened.'); }
    URL.revokeObjectURL(objectURL);
    const reader = new FileReader();
    reader.onload = async () => { try { await mutation('/api/floor-plan', { building_id: state.building.id, type: file.type, data: String(reader.result).split(',')[1] }); state.building.plan_type = file.type; state.planVersion = Date.now(); renderEditor(); toast('Floor plan uploaded'); } catch (error) { toast(error.message); } };
    reader.readAsDataURL(file);
  };
  map.addEventListener('pointerdown', beginDrag);
  map.addEventListener('keydown', e => { const room = e.target.closest('[data-room]'); if (room && ['Enter', ' '].includes(e.key)) { e.preventDefault(); if (state.selected !== room.dataset.room) state.selectedCluster = ''; state.selected = room.dataset.room; state.selectedSensor = e.target.closest('[data-sensor]')?.dataset.sensor || ''; renderEditor(); } });
}
async function loadClusterRooms() {
  const buildingId = state.building.id, userId = state.user.id;
  const query = `building_id=${encodeURIComponent(buildingId)}`;
  const [roomData, clusterData] = await Promise.all([api(`/api/rooms?${query}`), api(`/api/clusters?${query}`)]);
  if (state.user?.id !== userId || state.building?.id !== buildingId) return;
  state.clusters = clusterData.clusters;
  state.rooms = roomsWithClusters(roomData.rooms, state.clusters);
}

function clusterSensorFields(sensors = [], room = null) {
  return SENSOR_TYPES.map(type => {
    const sensor = sensors.find(item => item.type === type);
    const pos = sensor ? localPosition(sensor, room) : { x: 0.5, y: 0.2 };
    return `<fieldset><legend><label><input type="checkbox" name="${type}-enabled" ${sensor ? 'checked' : ''}> ${esc(type)}</label></legend><div class="field-row">${[['x', 'Left in room (0–1)', pos.x], ['y', 'Top in room (0–1)', pos.y], ['rotation', 'Rotation (°)', sensor?.rotation ?? 0]].map(([key, label, value]) => `<div class="field"><label>${label}<input name="${type}-${key}" type="number" min="0" ${key === 'rotation' ? '' : 'max="1"'} step="any" value="${value}"></label></div>`).join('')}</div></fieldset>`;
  }).join('');
}

function clusterForms(room) {
  const clusters = state.clusters.filter(cluster => cluster.room_id === room.id);
  const current = clusters.find(cluster => cluster.id === state.selectedCluster) || clusters[0];
  state.selectedCluster = current?.id || '';
  const credential = state.clusterCredential;
  const unsupported = current?.sensors.some(sensor => !SENSOR_TYPES.includes(sensor.type));
  return `<form class="form-stack" id="cluster-create"><h2>Create a cluster</h2><p class="muted small">All selected sensors belong to this room. One of each type per cluster. Positions use room-local coordinates. Rotation: 0° up, 90° right; 0 ≤ angle &lt; 360.</p><div class="field"><label for="cluster-identifier">Unique hardware identifier</label><input id="cluster-identifier" name="cluster_identifier" maxlength="100" required></div>${clusterSensorFields([], room)}<button class="button" type="submit">Create cluster and sensors</button></form>${credential ? `<section class="form-stack"><h3>New cluster credential</h3><p>Copy now for ${esc(credential.identifier)}. It is returned only at creation; closing this page loses this display.</p><textarea readonly aria-label="New cluster credential">${esc(credential.value)}</textarea><button class="button" id="dismiss-credential" type="button">Dismiss credential</button></section>` : ''}<div class="divider"></div>${current ? `<label for="cluster-picker">Cluster in this room</label><select id="cluster-picker">${clusters.map(cluster => `<option value="${esc(cluster.id)}" ${cluster.id === current.id ? 'selected' : ''}>${esc(cluster.cluster_identifier)}</option>`).join('')}</select><form class="form-stack" id="cluster-update"><h2>Update complete sensor roster</h2><label>Room for this entire cluster<select name="room_id">${state.rooms.map(item => `<option value="${esc(item.id)}" ${item.id === current.room_id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>${clusterSensorFields(current.sensors, room)}<p class="muted small">Keep every sensor you want. Unchecking a type removes it from the active cluster (the API retains its disabled record and history). Re-selecting it restores the same sensor ID.</p><button class="button" type="submit" ${unsupported ? 'disabled' : ''}>Save entire cluster</button>${unsupported ? '<p role="alert">This legacy cluster contains an unsupported sensor type. Its roster is read-only here; create a hardware cluster with mmwave, husky or thermal sensors.</p>' : ''}<p class="mono">Cluster ID: ${esc(current.id)}</p></form>` : '<p class="muted">No clusters in this room yet.</p>'}`;
}

function rosterFromForm(form) {
  const data = new FormData(form);
  return SENSOR_TYPES.filter(type => data.has(`${type}-enabled`)).map(type => ({ type, ...Object.fromEntries(['x', 'y', 'rotation'].map(key => [key, data.get(`${type}-${key}`)])) }));
}

function bindClusterForms(room) {
  document.querySelector('#dismiss-credential')?.addEventListener('click', () => { state.clusterCredential = null; editorPanel(); });
  document.querySelector('#cluster-picker')?.addEventListener('change', event => { state.selectedCluster = event.target.value; editorPanel(); });
  const editing = state.clusters.find(cluster => cluster.id === state.selectedCluster);
  const initialVersion = editing ? clusterVersion(editing) : null;
  document.querySelector('#cluster-create').onsubmit = async event => {
    event.preventDefault(); const button = event.target.querySelector('button[type="submit"]'); button.disabled = true;
    try {
      const payload = toServerClusterPayload(clusterPayload(room.id, rosterFromForm(event.target), new FormData(event.target).get('cluster_identifier')), room);
      const saved = await mutation('/api/clusters', payload);
      state.selectedCluster = saved.id;
      state.clusterCredential = { identifier: saved.cluster_identifier, value: saved.credential };
      await refresh(); toast('Cluster and sensors created');
    } catch (error) { toast(error.message); } finally { button.disabled = false; }
  };
  document.querySelector('#cluster-update')?.addEventListener('submit', async event => {
    event.preventDefault(); if (editing.sensors.some(sensor => !SENSOR_TYPES.includes(sensor.type))) return;
    const button = event.target.querySelector('button[type="submit"]'); button.disabled = true;
    try {
      const destinationRoom = state.rooms.find(r => r.id === new FormData(event.target).get('room_id'));
      const payload = toServerClusterPayload(clusterPayload(destinationRoom.id, rosterFromForm(event.target)), destinationRoom, editing.sensors);
      const fresh = (await api(`/api/clusters?building_id=${encodeURIComponent(state.building.id)}`)).clusters.find(cluster => cluster.id === editing.id);
      if (!fresh || clusterVersion(fresh) !== initialVersion) {
        await refresh(); throw new Error('This cluster changed since you opened it. Review its refreshed sensors and try again.');
      }
      const saved = await mutation(`/api/clusters/${editing.id}`, payload, 'PATCH');
      state.selected = saved.room_id; state.selectedSensor = ''; await refresh(); toast('Complete cluster configuration saved');
    } catch (error) { toast(error.message); } finally { button.disabled = false; }
  });
}

function roomCoordinateFields(room) {
  const fields = metricFloor()
    ? [['x', 'Center X (m)'], ['y', 'Center Y (m)'], ['width', 'Width (m)'], ['length', 'Length (m)']]
    : [['x', 'Left (%)'], ['y', 'Top (%)'], ['width', 'Width (%)'], ['height', 'Height (%)']];
  return fields.map(([key, label]) => `<div class="field"><label for="room-${key}">${label}</label><input id="room-${key}" name="${key}" type="number" ${metricFloor() ? '' : 'min="0" max="100"'} step="any" value="${num(metricFloor() ? room[key] : room[key] * 100, 3)}" required></div>`).join('');
}
function sensorCoordinateFields(sensor) {
  const metric = metricFloor();
  return `<div class="field"><label for="sensor-x">${metric ? 'World X (m)' : 'Left in room (%)'}</label><input id="sensor-x" name="x" type="number" step="any" value="${num(metric ? sensor.x : sensor.x * 100, 4)}" required></div><div class="field"><label for="sensor-y">${metric ? 'World Y (m)' : 'Top in room (%)'}</label><input id="sensor-y" name="y" type="number" step="any" value="${num(metric ? sensor.y : sensor.y * 100, 4)}" required></div>`;
}
function editorPanel() {
  const room = state.rooms.find(r => r.id === state.selected);
  const panel = document.querySelector('#editor-panel');
  if (!room) { panel.innerHTML = '<div class="empty-state">Select a room to personalize it, or add your first room.</div>'; return; }
  const sensor = room.sensors.find(s => s.id === state.selectedSensor);
  panel.innerHTML = `<form class="form-stack" id="room-form"><h2>Room details</h2><div class="field"><label for="room-name">Name</label><input id="room-name" name="name" value="${esc(room.name)}" maxlength="100" required></div><div class="field"><label for="capacity">Capacity</label><input id="capacity" name="capacity" type="number" min="1" max="100000" value="${room.capacity}" required></div><label class="checkbox"><input type="checkbox" name="restricted" ${room.restricted ? 'checked' : ''}>Restricted room</label><div class="divider"></div><div class="field-row">${roomCoordinateFields(room)}</div><button class="button primary" type="submit">Save room details</button><p class="mono">Room ID: ${esc(room.id)}</p></form><div class="divider"></div>${clusterForms(room)}${sensor ? `<div class="divider"></div><form class="form-stack" id="sensor-position"><h2>${esc(sensor.name)}</h2><div class="field-row">${sensorCoordinateFields(sensor)}</div><div class="field"><label for="sensor-rotation">Rotation (°)</label><input id="sensor-rotation" name="rotation" type="number" min="0" step="any" value="${sensor.rotation ?? 0}" required><p class="muted small">0 ≤ rotation &lt; 360. Up 0°, right 90°, down 180°, left 270°.</p></div><button class="button" type="submit">Save sensor pose</button><p class="mono">Sensor ID: ${esc(sensor.id)}</p></form>` : ''}`;
  document.querySelector('#room-form').onsubmit = async e => {
    e.preventDefault(); const data = Object.fromEntries(new FormData(e.target));
    try { await saveRoom({ ...room, ...data, capacity: Number(data.capacity), restricted: Boolean(data.restricted), ...Object.fromEntries((metricFloor() ? ['x', 'y', 'width', 'length'] : ['x', 'y', 'width', 'height']).map(k => [k, Number(data[k]) / (metricFloor() ? 1 : 100)])) }); await refresh(); toast('Room saved'); } catch (error) { toast(error.message); }
  };
  bindClusterForms(room);
  document.querySelector('#sensor-position')?.addEventListener('submit', async e => {
    e.preventDefault(); const data = Object.fromEntries(new FormData(e.target));
    try { await mutation(`/api/sensors/${sensor.id}`, { x: Number(data.x) / (metricFloor() ? 1 : 100), y: Number(data.y) / (metricFloor() ? 1 : 100), rotation: sensorRotation(data.rotation) }, 'PATCH'); await refresh(); toast('Sensor position saved'); } catch (error) { toast(error.message); }
  });
}
function beginDrag(e) {
  if (e.button !== 0) return;
  const roomEl = e.target.closest('[data-room]'); if (!roomEl) return;
  e.preventDefault();
  const room = state.rooms.find(r => r.id === roomEl.dataset.room), sensorEl = e.target.closest('[data-sensor]');
  const sensor = sensorEl ? room.sensors.find(s => s.id === sensorEl.dataset.sensor) : null;
  if (state.selected !== room.id) state.selectedCluster = '';
  state.selected = room.id; state.selectedSensor = sensor?.id || '';
  if (sensor) state.selectedCluster = sensor.cluster_id;
  for (const el of document.querySelectorAll('[data-room]')) el.classList.toggle('selected', el.dataset.room === room.id);
  editorPanel();
  const target = sensor || room, initial = { ...target }, startX = e.clientX, startY = e.clientY;
  const rect = document.querySelector('#floor-map').getBoundingClientRect();
  const resize = Boolean(e.target.closest('[data-resize]'));
  const captured = sensorEl || roomEl; captured.setPointerCapture(e.pointerId);
  const move = event => {
    const dx = (event.clientX - startX) / rect.width, dy = (event.clientY - startY) / rect.height;
    if (metricFloor()) {
      const b = physicalBuilding();
      if (sensor) {
        sensor.x = clamp(initial.x + dx * b.width, room.x - room.width / 2, room.x + room.width / 2);
        sensor.y = clamp(initial.y - dy * b.length, room.y - room.length / 2, room.y + room.length / 2);
        const pos = mapSensorPosition(sensor, room);
        sensorEl.style.left = `${pos.left}%`; sensorEl.style.top = `${pos.top}%`;
      } else if (resize) {
        room.width = clamp(initial.width + dx * b.width, 0.5, b.width);
        room.length = clamp(initial.length + dy * b.length, 0.5, b.length);
        room.x = initial.x + (room.width - initial.width) / 2;
        room.y = initial.y - (room.length - initial.length) / 2;
        const pos = mapRoomPosition(room);
        Object.assign(roomEl.style, { left: `${pos.left}%`, top: `${pos.top}%`, width: `${pos.width}%`, height: `${pos.height}%` });
      } else {
        room.x = clamp(initial.x + dx * b.width, -b.width / 2 + room.width / 2, b.width / 2 - room.width / 2);
        room.y = clamp(initial.y - dy * b.length, -b.length / 2 + room.length / 2, b.length / 2 - room.length / 2);
        const pos = mapRoomPosition(room);
        roomEl.style.left = `${pos.left}%`; roomEl.style.top = `${pos.top}%`;
      }
    } else {
      if (sensor) { sensor.x = clamp(initial.x + dx / room.width, 0, 1); sensor.y = clamp(initial.y + dy / room.height, 0, 1); sensorEl.style.left = `${sensor.x * 100}%`; sensorEl.style.top = `${sensor.y * 100}%`; }
      else if (resize) { room.width = clamp(initial.width + dx, 0.05, 1 - room.x); room.height = clamp(initial.height + dy, 0.05, 1 - room.y); roomEl.style.width = `${room.width * 100}%`; roomEl.style.height = `${room.height * 100}%`; }
      else { room.x = clamp(initial.x + dx, 0, 1 - room.width); room.y = clamp(initial.y + dy, 0, 1 - room.height); roomEl.style.left = `${room.x * 100}%`; roomEl.style.top = `${room.y * 100}%`; }
    }
  };
  const finish = async event => {
    captured.removeEventListener('pointermove', move); captured.removeEventListener('pointerup', finish); captured.removeEventListener('pointercancel', finish);
    if (event.type === 'pointercancel') Object.assign(target, initial);
    else try { if (sensor) await mutation(`/api/sensors/${sensor.id}`, { x: sensor.x, y: sensor.y, rotation: sensorRotation(sensor.rotation ?? 0) }, 'PATCH'); else await saveRoom(room); } catch (error) { Object.assign(target, initial); toast(error.message); }
    await refresh();
  };
  captured.addEventListener('pointermove', move); captured.addEventListener('pointerup', finish); captured.addEventListener('pointercancel', finish);
}

function renderPage() {
  if (!state.dashboard) { document.querySelector('#page').innerHTML = '<div class="empty-state">Loading your workspace…</div>'; return; }
  if (state.view === 'floor-plan') renderEditor(); else if (state.view === 'alerts') renderAlerts(); else if (state.view === 'validation') renderValidation(); else renderOverview();
}
async function refresh(showToast = false) {
  if (!state.user || !state.building) return;
  const sequence = ++refreshSequence;
  const userId = state.user.id;
  try {
    const params = new URLSearchParams({ building_id: state.building.id, source: state.source, ...(state.selected ? { room_id: state.selected } : {}) });
    const d = await api(`/api/dashboard?${params}`);
    if (sequence !== refreshSequence || !state.user || state.user.id !== userId) return;
    state.dashboard = d; state.selected = d.selected_room_id || ''; state.offline = false;
    if (state.view === 'floor-plan') await loadClusterRooms();
    if (sequence !== refreshSequence || !state.user || state.user.id !== userId) return;
    renderShell(); if (showToast) toast('Dashboard refreshed');
  } catch (error) { if (sequence === refreshSequence && state.user?.id === userId) { state.offline = true; renderShell(); toast(error.message); } }
}
async function enterWorkspace() {
  state.view = navView();
  const buildings = await api('/api/buildings'); state.building = buildings.buildings[0];
  await loadClusterRooms();
  state.selected = state.rooms[0]?.id || '';
  if (!state.demoEnabled) state.source = 'isaacsim';
  await refresh();
  clearInterval(pollTimer); pollTimer = setInterval(() => { if (state.view !== 'floor-plan') refresh(); }, 5000);
  registerTools();
}
function registerTools() {
  toolsLifecycle?.abort();
  if (!document.modelContext?.registerTool) return;
  toolsLifecycle = new AbortController();
  const context = document.modelContext;
  try {
    Promise.resolve(context.registerTool({ name: 'get_room_status', description: 'Read the visible workspace room estimates and their data source.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true }, execute: async input => { if (!input || Object.keys(input).length) throw new Error('No arguments are accepted.'); await refresh(); return { source: state.source, rooms: state.dashboard.rooms.map(r => ({ id: r.id, name: r.name, restricted: r.restricted, present: r.latest?.stale || state.offline ? null : r.latest?.present ?? null, count: r.latest?.stale || state.offline ? null : r.latest?.count ?? null })) }; } }, { signal: toolsLifecycle.signal })).catch(() => {});
    Promise.resolve(context.registerTool({ name: 'create_room', description: 'Create and save a room in the current building, then open its floor-plan editor.', inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 100 }, capacity: { type: 'integer', minimum: 1 }, restricted: { type: 'boolean' } }, required: ['name', 'capacity', 'restricted'], additionalProperties: false }, execute: async input => { if (!input || typeof input.name !== 'string' || !input.name.trim() || !Number.isInteger(input.capacity) || typeof input.restricted !== 'boolean' || Object.keys(input).some(k => !['name', 'capacity', 'restricted'].includes(k))) throw new Error('Supply a name, integer capacity, and boolean restriction setting.'); await addRoom(); const room = { id: state.selected }; state.view = 'floor-plan'; location.hash = 'floor-plan'; await refresh(); return { room_id: room.id, name: input.name }; } }, { signal: toolsLifecycle.signal })).catch(() => {});
  } catch { /* Browsers without this optional API continue using the visible controls. */ }
}
window.addEventListener('hashchange', async () => { if (state.user) { state.view = navView(); await refresh(); } });
async function boot() {
  try { const session = await api('/api/session'); state.demoEnabled = false; state.user = session.user; state.csrf = session.csrf || ''; if (state.user) await enterWorkspace(); else renderLogin(session.setup_required); }
  catch (error) { app.innerHTML = `<div class="boot"><h1>Unable to connect</h1><p class="muted">${esc(error.message)}</p><button class="button" id="retry">Try again</button></div>`; document.querySelector('#retry').onclick = boot; }
}
boot();
