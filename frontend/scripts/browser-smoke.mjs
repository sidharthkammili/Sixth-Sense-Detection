import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { createApplication } from '../../backend/dist/server/app.js';
import { insertReading } from '../../backend/dist/server/store.js';

const account = { name: 'Browser reviewer', email: 'browser@example.com', password: randomBytes(24).toString('base64url') };
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const navigate = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=', 'base64');

async function fixture(t, demoEnabled) {
  const temporaryRoot = resolve(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, 'ssd-browser-'));
  const { app, db } = createApplication({ dataDir: directory, demoEnabled, secureCookies: false });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    db.close();
    if (dirname(directory) === temporaryRoot && basename(directory).startsWith('ssd-browser-')) {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  return { db, origin: `http://127.0.0.1:${server.address().port}` };
}

async function browserPage(t, baseURL) {
  const browser = await chromium.launch(process.env.SSD_CHROME_EXECUTABLE
    ? { executablePath: process.env.SSD_CHROME_EXECUTABLE } : { channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 1000 } });
  const issues = [];
  const expectedHttpErrors = new Set();
  page.on('pageerror', error => issues.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const httpStatus = message.text().match(/responded with a status of (\d{3})/);
    if (!httpStatus || !expectedHttpErrors.has(Number(httpStatus[1]))) issues.push(message.text());
  });
  return { page, issues, expectedHttpErrors };
}

async function setup(page) {
  await page.goto('/');
  await heading(page, 'Set up your workspace').waitFor();
  await page.getByLabel('Full name').fill(account.name);
  await page.getByLabel('Building name').fill('Browser test building');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await button(page, 'Create workspace').click();
  await heading(page, 'Room observations').waitFor();
}

async function signIn(page) {
  await heading(page, 'Sign in').waitFor();
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await button(page, 'Sign in').click();
  await heading(page, 'Room observations').waitFor();
}

test('production dashboard works through real configuration, monitoring and account flows', { timeout: 75_000 }, async t => {
  assert.ok(existsSync(resolve(import.meta.dirname, '../dist/index.html')), 'Build the frontend before running its production browser checks.');
  const { origin, db } = await fixture(t, false);
  const { page, issues, expectedHttpErrors } = await browserPage(t, origin);
  const monitoringRequests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/dashboard')) monitoringRequests.push(url);
  });
  await setup(page);
  assert.equal(await page.locator('.sidebar').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(16, 35, 52)');
  await page.getByText('No rooms configured. Add a room in Building & rooms.').waitFor();

  await navigate(page, 'Building & rooms');
  await heading(page, 'New room').waitFor();
  await page.getByLabel('Room name').fill('Equipment room');
  await page.getByLabel('Center x offset (m)').fill('-30');
  await page.getByLabel('Center y offset (m)').fill('4');
  await page.getByLabel('Width · x (m)').first().fill('6');
  await page.getByLabel('Length · y (m)').first().fill('8');
  await page.getByLabel('Floor-to-ceiling height (m)').fill('3.5');
  await page.getByLabel('Capacity (people)').fill('6');
  await page.getByLabel('Restricted room').check();
  expectedHttpErrors.add(409);
  await button(page, 'Create room').click();
  await page.getByRole('alert').filter({ hasText: 'Room must fit within floorplan' }).waitFor();
  await page.getByLabel('Center x offset (m)').fill('-8');
  await button(page, 'Create room').click();
  await button(page, 'Save room').waitFor();
  await page.getByLabel('Room name').fill('Restricted lab');
  await button(page, 'Save room').click();
  await button(page, 'Restricted lab').waitFor();
  assert.equal(db.prepare('SELECT x, y, width, length, height, restricted FROM rooms').get().x, -8);

  await page.getByLabel('Building name').fill('Updated building');
  await button(page, 'Save building').click();
  await page.getByText('Building settings saved.').waitFor();
  await page.getByLabel('PNG or JPEG').setInputFiles({ name: 'test-plan.png', mimeType: 'image/png', buffer: png });
  await button(page, 'Upload image').click();
  await page.getByText('Floor-plan image uploaded.').waitFor();
  await page.waitForFunction(() => document.querySelector('.reference-image')?.naturalWidth === 1);

  await navigate(page, 'Sensor clusters');
  await page.getByLabel('Cluster identifier').fill('lab-cluster');
  await page.getByLabel('C4001 presence').check();
  await page.getByLabel('MLX90640 thermal').check();
  await page.getByLabel('Mount x offset (m)').fill('-8');
  await page.getByLabel('Mount y offset (m)').fill('4');
  await page.getByLabel('Mounting height · z (m)').fill('2');
  await page.getByLabel('Pitch (°)').fill('15');
  await page.getByLabel('Yaw · rotation (°)').fill('360');
  await button(page, 'Create cluster').click();
  await page.getByRole('alert').filter({ hasText: 'below 360' }).waitFor();
  await page.getByLabel('Yaw · rotation (°)').fill('90');
  await button(page, 'Create cluster').click();
  await heading(page, 'Cluster creation credential').waitFor();
  await button(page, 'Dismiss').click();
  await heading(page, 'Edit cluster').waitFor();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sensors WHERE x=-8 AND y=4 AND z=2 AND pitch=15 AND rotation=90').get().n, 2);
  const thermal = db.prepare("SELECT id FROM sensors WHERE type='thermal'").get().id;
  await page.getByLabel('MLX90640 thermal').uncheck();
  await page.getByLabel('Yaw · rotation (°)').fill('135');
  await button(page, 'Save cluster').click();
  await page.getByText('Cluster saved.').waitFor();
  assert.equal(db.prepare('SELECT enabled FROM sensors WHERE id=?').get(thermal).enabled, 0);
  await page.getByLabel('MLX90640 thermal').check();
  await button(page, 'Save cluster').click();
  await page.getByText('Cluster saved.').waitFor();
  assert.equal(db.prepare('SELECT rotation FROM sensors WHERE id=? AND enabled=1').get(thermal).rotation, 135);
  await page.reload();
  await page.getByRole('button', { name: /lab-cluster/ }).click();
  assert.equal(await page.getByLabel('Yaw · rotation (°)').inputValue(), '135');

  const room = db.prepare('SELECT id FROM rooms').get();
  const building = db.prepare('SELECT id FROM buildings').get();
  const secondRoomId = randomUUID();
  db.prepare('INSERT INTO rooms(id, building_id, name, capacity, restricted, x, y, width, length, height) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(secondRoomId, building.id, 'Second room', 10, 0, 10, 4, 6, 8, 3);
  const cluster = db.prepare('SELECT id FROM clusters').get();
  const now = new Date().toISOString();
  insertReading(db, { event_id: randomUUID(), room_id: room.id, cluster_id: cluster.id, sensor_id: thermal,
    source: 'physical', captured_at: now, recorded_at: now, present: 1, count: 2, confidence: 0.8,
    lower_count: 1, upper_count: 3, positions: [[-8, 4], [-8.2, 4.2]], duration_seconds: 60, event_type: 'entry' });
  await navigate(page, 'Overview');
  const headcount = page.locator('.reading dd').first();
  await headcount.filter({ hasText: /^2$/ }).waitFor();
  await page.locator('g[aria-label="Occupancy grid"] title')
    .filter({ hasText: 'Cell (17, 29): 60 person-seconds' }).waitFor({ state: 'attached' });
  await page.getByRole('region', { name: 'Room observations table' }).getByRole('cell', { name: '2' }).waitFor();
  const roomPicker = page.getByRole('combobox', { name: 'Room', exact: true });
  await roomPicker.selectOption(secondRoomId);
  await page.getByText('No readings received for this room and source.').waitFor();
  await roomPicker.selectOption(room.id);
  await headcount.filter({ hasText: /^2$/ }).waitFor();
  await navigate(page, 'Alerts');
  await heading(page, 'Restricted lab').waitFor();
  await button(page, 'Acknowledge').click();
  await page.getByText('Acknowledged', { exact: true }).waitFor();
  await navigate(page, 'Forecast');
  await page.getByText('Insufficient history', { exact: false }).waitFor();
  await page.getByLabel('Monitoring source').selectOption('isaacsim');
  await navigate(page, 'Overview');
  await page.getByText('No readings received for this room and source.').waitFor();
  insertReading(db, { event_id: randomUUID(), room_id: room.id, cluster_id: cluster.id, sensor_id: thermal,
    source: 'isaacsim', captured_at: new Date(Date.now() - 70_000).toISOString(), recorded_at: now, present: 0,
    count: 0, duration_seconds: 60, event_type: 'reading' });
  await button(page, 'Refresh').click();
  await page.getByText('Stale', { exact: true }).waitFor();
  assert.equal(await headcount.textContent(), '0');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  const accountId = db.prepare('SELECT id FROM users').get().id;
  const secondBuildingId = randomUUID();
  db.prepare('INSERT INTO buildings (id, name, width, length) VALUES (?, ?, 50, 50)').run(secondBuildingId, 'Second building');
  db.prepare("INSERT INTO user_buildings (user_id, building_id, role) VALUES (?, ?, 'owner')").run(accountId, secondBuildingId);
  await page.reload();
  await page.getByRole('alert').filter({ hasText: '2 assigned buildings' }).waitFor();
  db.prepare('DELETE FROM user_buildings WHERE building_id = ?').run(secondBuildingId);
  await page.reload();
  await heading(page, 'Room observations').waitFor();
  await button(page, 'Sign out').click();
  await signIn(page);
  expectedHttpErrors.add(401);
  db.exec('DELETE FROM sessions');
  await button(page, 'Refresh').click();
  await page.getByText('Your session expired. Sign in to continue.').waitFor();
  assert.ok(monitoringRequests.some(url => url.pathname === '/api/dashboard/heatmap' && url.searchParams.get('building_id') === building.id));
  assert.ok(monitoringRequests.some(url => url.pathname === `/api/dashboard/history/${secondRoomId}`));
  assert.ok(monitoringRequests.some(url => url.pathname === `/api/dashboard/history/${room.id}` && url.searchParams.get('source') === 'isaacsim'));
  assert.ok(monitoringRequests.some(url => url.pathname === '/api/dashboard/alerts' && url.searchParams.get('source') === 'physical'));
  assert.ok(monitoringRequests.every(url => url.pathname !== '/api/dashboard'));
  assert.deepEqual(issues, []);
});

test('room and cluster editors confirm deletion and reconcile the plan after empty 204s', { timeout: 60_000 }, async t => {
  const { origin, db } = await fixture(t, false);
  assert.equal(db.prepare('PRAGMA foreign_key_list(sensors)').all().find(key => key.from === 'cluster_id').on_delete, 'CASCADE');

  const { page, issues, expectedHttpErrors } = await browserPage(t, origin);
  await setup(page);
  const { id: buildingId } = db.prepare('SELECT id FROM buildings').get();
  const keepRoomId = randomUUID();
  const doomedRoomId = randomUUID();
  const standaloneId = randomUUID();
  const cascadeClusterIds = [randomUUID(), randomUUID()];
  const insertRoom = db.prepare(`INSERT INTO rooms (id, building_id, name, x, y, width, length, height, capacity)
    VALUES (?, ?, ?, ?, 0, 4, 4, 3, 10)`);
  insertRoom.run(keepRoomId, buildingId, 'Keep room', -6);
  insertRoom.run(doomedRoomId, buildingId, 'Delete this room', 6);
  const insertCluster = db.prepare('INSERT INTO clusters (id, room_id, cluster_identifier) VALUES (?, ?, ?)');
  const insertSensor = db.prepare(`INSERT INTO sensors (id, cluster_id, type, x, y, z, pitch, rotation)
    VALUES (?, ?, 'mmwave', 0, 0, 2, 0, 90)`);
  insertCluster.run(standaloneId, keepRoomId, 'Standalone cluster');
  insertSensor.run(randomUUID(), standaloneId);
  for (const [index, clusterId] of cascadeClusterIds.entries()) {
    insertCluster.run(clusterId, doomedRoomId, `Room cluster ${index + 1}`);
    insertSensor.run(randomUUID(), clusterId);
  }

  const deleteRequests = [];
  page.on('request', request => {
    if (request.method() === 'DELETE') deleteRequests.push(new URL(request.url()).pathname);
  });
  const clusterPath = `/api/clusters/${standaloneId}`;
  const roomPath = `/api/rooms/${doomedRoomId}`;
  const deleteResponse = path => page.waitForResponse(response =>
    new URL(response.url()).pathname === path && response.request().method() === 'DELETE');
  const clusterChoice = page.getByRole('button', { name: /Standalone cluster/ });
  const plan = page.getByRole('img', { name: 'Top-down centered building plan' });
  const sensorMarker = plan.locator('title').filter({ hasText: 'C4001 presence' });
  const roomMarker = plan.locator('title').filter({ hasText: /^Delete this room$/ });

  await navigate(page, 'Sensor clusters');
  await clusterChoice.click();
  await sensorMarker.waitFor({ state: 'attached' });
  await button(page, 'Delete cluster').click();
  const clusterDialog = page.getByRole('dialog', { name: 'Delete cluster' });
  assert.match(await clusterDialog.textContent(), /Standalone cluster.*permanent/s);
  await button(clusterDialog, 'Cancel').click();
  await clusterDialog.waitFor({ state: 'hidden' });
  assert.deepEqual(deleteRequests, []);
  assert.equal(await clusterChoice.getAttribute('aria-pressed'), 'true');

  const hold = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  await page.route(`**${clusterPath}`, async route => {
    hold.started.resolve();
    await hold.release.promise;
    await route.continue();
  });
  let failClusterRefresh = true;
  expectedHttpErrors.add(503);
  await page.route('**/api/clusters?*', route => failClusterRefresh
    ? route.fulfill({ status: 503, json: { error: 'Temporary refresh failure.' } })
    : route.continue());
  await button(page, 'Delete cluster').click();
  const clusterDeleted = deleteResponse(clusterPath);
  try {
    await button(clusterDialog, 'Delete cluster').click();
    await hold.started.promise;
    assert.equal(await button(clusterDialog, 'Deleting…').isDisabled(), true);
    assert.equal(await button(clusterDialog, 'Cancel').isDisabled(), true);
    assert.equal(await clusterChoice.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(deleteRequests, [clusterPath]);
  } finally {
    hold.release.resolve();
  }
  assert.equal((await clusterDeleted).status(), 204);
  await heading(page, 'New cluster').waitFor();
  await clusterChoice.waitFor({ state: 'detached' });
  await sensorMarker.waitFor({ state: 'detached' });
  await page.getByRole('alert').filter({ hasText: 'Cluster deleted, but the configuration could not refresh.' }).waitFor();
  failClusterRefresh = false;
  await button(page, 'Try again').click();
  await page.getByRole('alert').waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('button', { name: /Room cluster 1/ }).waitFor();
  assert.equal(await clusterChoice.count(), 0);

  await navigate(page, 'Building & rooms');
  const roomChoice = button(page, 'Delete this room');
  await roomChoice.click();
  await roomMarker.waitFor({ state: 'attached' });
  await button(page, 'Delete room').click();
  const roomDialog = page.getByRole('dialog', { name: 'Delete room' });
  assert.match(await roomDialog.textContent(), /Delete this room.*permanent.*clusters will also be deleted/s);
  await button(roomDialog, 'Cancel').click();
  await roomDialog.waitFor({ state: 'hidden' });
  assert.deepEqual(deleteRequests, [clusterPath]);
  assert.equal(await roomChoice.getAttribute('aria-pressed'), 'true');

  expectedHttpErrors.add(403);
  db.prepare("UPDATE user_buildings SET role = 'viewer' WHERE building_id = ?").run(buildingId);
  await button(page, 'Delete room').click();
  const denied = deleteResponse(roomPath);
  await button(roomDialog, 'Delete room').click();
  assert.equal((await denied).status(), 403);
  await page.getByRole('alert').filter({ hasText: 'You do not have permission to modify this building.' }).waitFor();
  assert.equal(await roomChoice.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByLabel('Room name').inputValue(), 'Delete this room');
  assert.equal(await roomMarker.count(), 1);

  db.prepare("UPDATE user_buildings SET role = 'owner' WHERE building_id = ?").run(buildingId);
  await button(page, 'Delete room').click();
  const roomDeleted = deleteResponse(roomPath);
  await button(roomDialog, 'Delete room').click();
  assert.equal((await roomDeleted).status(), 204);
  await heading(page, 'New room').waitFor();
  await roomChoice.waitFor({ state: 'detached' });
  await roomMarker.waitFor({ state: 'detached' });
  assert.deepEqual(deleteRequests, [clusterPath, roomPath, roomPath]);
  await page.reload();
  await button(page, 'Keep room').waitFor();
  assert.equal(await roomChoice.count(), 0);
  assert.equal(await roomMarker.count(), 0);

  await navigate(page, 'Sensor clusters');
  await page.getByText('No clusters configured.').waitFor();
  assert.equal(await page.getByRole('button', { name: /Room cluster [12]/ }).count(), 0);
  assert.equal(await page.getByRole('option', { name: 'Delete this room' }).count(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sensors').get().count, 0);
  assert.deepEqual(issues, []);
});

test('Vite proxies real setup and serves the demo forecast', { timeout: 60_000 }, async t => {
  const { origin } = await fixture(t, true);
  const root = resolve(import.meta.dirname, '..');
  const vite = await createServer({ root, server: { port: 0, proxy: { '/api': { target: origin } } } });
  t.after(() => vite.close());
  await vite.listen();
  const address = vite.httpServer.address();
  const { page, issues } = await browserPage(t, `http://127.0.0.1:${address.port}`);
  await setup(page);
  await page.getByLabel('Monitoring source').selectOption('demo');
  await navigate(page, 'Forecast');
  await page.getByRole('img', { name: /Predicted headcount/ }).waitFor();
  await page.getByText('View hourly values').click();
  await page.getByRole('columnheader', { name: 'Expected people' }).waitFor();
  assert.deepEqual(issues, []);
});
