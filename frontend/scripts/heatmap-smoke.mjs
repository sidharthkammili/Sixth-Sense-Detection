import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { insertReading } from '../../backend/dist/server/store.js';
import { workspace } from '../../backend/dist/tests/helpers/workspace.mjs';
import { ApiError, createApi } from '../src/api.ts';
import { heatmapPalette } from '../src/plan.tsx';

async function heatmapFixture(t, end = Date.now()) {
  const w = await workspace(t);
  w.db.prepare('UPDATE buildings SET width = ?, length = ? WHERE id = ?').run(2.5, 2.25, w.building.id);
  // This room spans exactly the first two cells in the bottom row.
  const room = await w.room({ name: 'Fixture room', x: -.25, y: -.625, width: 2, length: 1, height: 2 });
  const northRoom = await w.room({ name: 'North room', x: 0, y: .5, width: 2.5, length: 1.25, height: 2 });
  function addReading(source, minutesAgo, duration, positions) {
    const timestamp = new Date(end - minutesAgo * 60_000).toISOString();
    insertReading(w.db, {
      event_id: randomUUID(), room_id: positions.length ? northRoom.id : room.id, source, captured_at: timestamp,
      recorded_at: timestamp, present: 1, count: 1, duration_seconds: duration, positions,
    });
  }
  addReading('physical', 10, 3, []); // Person-seconds are split between (0, 0) and (1, 0).
  addReading('physical', 15, 5, [[-1, 0], { x: .5, y: 1 }]);
  addReading('physical', 20, 10, [[0, 0]]);
  addReading('physical', 120, 12, [[1, 1]]);
  addReading('isaacsim', 20, 8, [[0, 0]]);
  return w;
}

test('heatmap helper sends UTC bounds and returns raw dimensions, indices and occupancy', async t => {
  const w = await heatmapFixture(t, Date.parse('2026-01-02T11:00:00Z'));
  const fetchFromBackend = globalThis.fetch;
  const requests = [];
  t.mock.method(globalThis, 'fetch', (path, options) => {
    const url = new URL(path, w.base);
    requests.push({ url, signal: options.signal });
    const headers = new Headers(options.headers);
    headers.set('cookie', w.auth.cookie);
    return fetchFromBackend(url, { ...options, headers });
  });
  const api = createApi(w.auth.csrf);
  const signal = new AbortController().signal;
  const query = {
    building_id: w.building.id, source: 'physical',
    start: '2026-01-02T02:00:00-06:00', end: '2026-01-02T05:00:00-06:00',
  };
  const result = await api.heatmap(query, signal);
  assert.equal(requests[0].url.pathname, '/api/dashboard/heatmap');
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), {
    ...query, start: '2026-01-02T08:00:00.000Z', end: '2026-01-02T11:00:00.000Z',
  });
  assert.equal(requests[0].signal, signal);
  assert.equal(result.building_id, query.building_id);
  assert.equal(result.source, 'physical');
  assert.deepEqual([result.width, result.length], [2.5, 2.25]);
  assert.deepEqual([result.start, result.end], ['2026-01-02T08:00:00.000Z', '2026-01-02T11:00:00.000Z']);
  assert.equal(result.cells.length, 9);
  assert.deepEqual(new Map(result.cells.map(({ x, y, occupancy }) => [`${x},${y}`, occupancy])), new Map([
    ['0,0', 1.5], ['1,0', 1.5], ['2,0', 0],
    ['0,1', 5], ['1,1', 10], ['2,1', 0],
    ['0,2', 0], ['1,2', 0], ['2,2', 12],
  ]));

  assert.throws(() => api.heatmap({ ...query, end: query.start }, signal), /start must be earlier than end/);
  assert.equal(requests.length, 1);
  await assert.rejects(api.heatmap({ ...query, building_id: randomUUID() }, signal),
    error => error instanceof ApiError && error.status === 404 && error.message === 'Building not found.');
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(api.heatmap(query, aborted.signal), { name: 'AbortError' });
});

test('heatmap aligns with rooms, follows source and time range, and handles missing or stale responses', { timeout: 60_000 }, async t => {
  const fixtureEnd = Date.now();
  const w = await heatmapFixture(t, fixtureEnd);
  assert.equal((await w.request('/api/dashboard')).status, 404);
  const browser = await chromium.launch(process.env.SSD_CHROME_EXECUTABLE
    ? { executablePath: process.env.SSD_CHROME_EXECUTABLE } : { channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: w.base, viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Kolkata' });
  const requestedQueries = [];
  const historyQueries = [];
  const retiredRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/dashboard') retiredRequests.push(request.url());
    if (url.pathname.startsWith('/api/dashboard/history/')) historyQueries.push(url);
  });

  let responseMode = 'normal';
  let holdPhysical;
  await page.route('**/api/dashboard/heatmap?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    requestedQueries.push(query);
    if (responseMode === 'failed') {
      await route.fulfill({ status: 422, json: { error: 'Heatmap request could not be completed.' } });
      return;
    }
    const response = await route.fetch();
    const body = await response.json();
    // Reverse the real response to verify geometry is independent of array order.
    body.cells = responseMode === 'unavailable' ? [] : body.cells.reverse();
    const hold = query.get('source') === 'physical' && holdPhysical;
    if (hold) {
      hold.started.resolve();
      await hold.release.promise;
    }
    try {
      await route.fulfill({ response, json: body });
    } catch (error) {
      if (!hold) throw error; // The superseded browser request may already be aborted.
    } finally {
      if (hold) hold.finished.resolve();
    }
  });

  await page.goto('/#spaces');
  await page.getByLabel('Email').fill(w.account.email);
  await page.getByLabel('Password', { exact: true }).fill(w.account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Heatmap' }).click();
  await page.getByRole('heading', { name: 'Accumulated occupancy (person-seconds)' }).waitFor();
  const svg = page.getByRole('img', { name: 'Top-down occupancy heatmap' });
  const grid = svg.locator('g[aria-label="Occupancy grid"]');
  const cell = (x, y, occupancy) => grid.locator('rect').filter({
    has: page.locator('title').getByText(`Cell (${x}, ${y}): ${occupancy} person-seconds`, { exact: true }),
  });
  const source = page.getByLabel('Monitoring source');
  const range = page.getByLabel('Time range');
  const scale = page.getByRole('group', { name: 'Occupancy color scale' });
  const scaleMax = maximum => scale.getByText(`${maximum.toLocaleString()} person-seconds`, { exact: true });
  const bottomLeft = cell(0, 0, 1.5);
  const topRight = cell(2, 2, 12);
  await topRight.waitFor();
  assert.equal(await range.inputValue(), '1440');
  const firstQuery = requestedQueries[0];
  assert.equal(firstQuery.get('building_id'), w.building.id);
  assert.equal(firstQuery.get('source'), 'physical');
  assert.equal(Date.parse(firstQuery.get('end')) - Date.parse(firstQuery.get('start')), 86_400_000);
  assert.deepEqual(await page.locator('time').evaluateAll(nodes => nodes.map(node => node.dateTime)),
    [firstQuery.get('start'), firstQuery.get('end')]);
  await scaleMax(8640).waitFor();
  for (const [x, y, occupancy, paletteIndex] of [[2, 0, 0, 0], [0, 0, 1.5, 1], [0, 1, 5, 1], [1, 1, 10, 1], [2, 2, 12, 1]]) {
    assert.equal(await cell(x, y, occupancy).getAttribute('fill'), heatmapPalette[paletteIndex]);
  }
  const bounds = rect => Promise.all(['x', 'y', 'width', 'height'].map(attr => rect.getAttribute(attr))).then(values => values.map(Number));
  assert.deepEqual(await bounds(bottomLeft), [-1.25, .125, 1, 1]);
  assert.deepEqual(await bounds(topRight), [.75, -1.125, .5, .25]);

  const room = svg.locator('g').filter({ has: page.locator('title').getByText('Fixture room', { exact: true }) });
  const building = svg.locator(':scope > rect');
  // Compare projected rectangle geometry without including the outline's stroke.
  const screenBounds = rect => rect.evaluate(node => {
    const { x, y, width, height } = node.getBBox();
    const transform = node.getScreenCTM();
    const topLeft = new DOMPoint(x, y).matrixTransform(transform);
    const bottomRight = new DOMPoint(x + width, y + height).matrixTransform(transform);
    return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
  });
  const near = (a, b) => assert.ok(Math.abs(a - b) < .01, `${a} does not align with ${b}`);
  const cellWidths = [];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await room.locator('text').isVisible(), true);
    const [south, north, roomRect, buildingRect] = await Promise.all(
      [bottomLeft, topRight, room.locator('rect'), building].map(screenBounds),
    );
    cellWidths.push(south.width);
    near(south.x, roomRect.x);
    near(south.y, roomRect.y);
    near(south.height, roomRect.height);
    near(south.y + south.height, buildingRect.y + buildingRect.height);
    near(north.x + north.width, buildingRect.x + buildingRect.width);
    near(north.y, buildingRect.y);
  }
  assert.notEqual(cellWidths[0], cellWidths[1]);

  const heatmapViewBox = await svg.getAttribute('viewBox');
  for (const [label, minutes] of [['Last 1 minute', 1], ['Last 5 minutes', 5], ['Last 30 minutes', 30]]) {
    await range.selectOption({ label });
    await scaleMax(minutes * 6).waitFor();
    const query = requestedQueries.at(-1);
    assert.equal(Date.parse(query.get('end')) - Date.parse(query.get('start')), minutes * 60_000);
  }

  const customStart = Math.floor((fixtureEnd - 20 * 60_000) / 60_000) * 60_000;
  const customEnd = customStart + 60_000;
  const localFields = await page.evaluate(timestamps => timestamps.map(timestamp => {
    const date = new Date(timestamp);
    return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }), [customStart, customEnd]);
  await range.selectOption({ label: 'Custom range' });
  const startField = page.getByLabel('Start date and time');
  const endField = page.getByLabel('End date and time');
  const apply = page.getByRole('button', { name: 'Apply range' });
  const beforeCustom = requestedQueries.length;
  await startField.fill(localFields[1]);
  await endField.fill(localFields[0]);
  await apply.click();
  await page.getByRole('alert').filter({ hasText: 'Enter a start date and time before the end.' }).waitFor();
  assert.equal(requestedQueries.length, beforeCustom);
  await startField.fill(localFields[0]);
  await endField.fill(localFields[1]);
  await apply.click();
  await scaleMax(10).waitFor();
  const customQuery = requestedQueries.at(-1);
  assert.equal(customQuery.get('start'), new Date(customStart).toISOString());
  assert.equal(customQuery.get('end'), new Date(customEnd).toISOString());
  assert.equal(await cell(1, 1, 10).getAttribute('fill'), heatmapPalette.at(-1));
  await source.selectOption('isaacsim');
  await scaleMax(8).waitFor();
  const refreshed = page.waitForRequest(request => new URL(request.url()).pathname === '/api/dashboard/heatmap');
  await page.getByRole('button', { name: 'Refresh' }).click();
  const refreshQuery = new URL((await refreshed).url()).searchParams;
  assert.equal(refreshQuery.get('start'), customQuery.get('start'));
  assert.equal(refreshQuery.get('end'), customQuery.get('end'));

  await source.selectOption('physical');
  await range.selectOption({ label: 'Last 1 hour' });
  await cell(2, 2, 0).waitFor();
  const hourQuery = requestedQueries.at(-1);
  assert.equal(Date.parse(hourQuery.get('end')) - Date.parse(hourQuery.get('start')), 3_600_000);
  await source.selectOption('isaacsim');
  await cell(1, 1, 8).waitFor();
  assert.equal(requestedQueries.at(-1).get('source'), 'isaacsim');

  const hold = { started: Promise.withResolvers(), release: Promise.withResolvers(), finished: Promise.withResolvers() };
  holdPhysical = hold;
  try {
    await source.selectOption('physical');
    await hold.started.promise;
    await page.getByText('Loading heatmap…').waitFor();
    assert.equal(await grid.count(), 0);
    await source.selectOption('demo');
    await cell(1, 1, 0).waitFor();
  } finally {
    hold.release.resolve();
    holdPhysical = undefined;
  }
  await hold.finished.promise;
  const zeroTitles = await grid.locator('title').allTextContents();
  assert.equal(zeroTitles.length, 9);
  assert.ok(zeroTitles.every(title => title.endsWith(': 0 person-seconds')));

  responseMode = 'failed';
  await source.selectOption('isaacsim');
  await page.getByRole('alert').filter({ hasText: 'Heatmap request could not be completed.' }).waitFor();
  assert.equal(await grid.count(), 0);
  responseMode = 'unavailable';
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('Heatmap data is unavailable for this source and time range.').waitFor();
  assert.equal(await grid.count(), 0);

  await page.getByRole('link', { name: 'Positions' }).click();
  const positionsMap = page.getByRole('img', { name: 'Top-down positions map' });
  await positionsMap.waitFor();
  assert.equal(await positionsMap.getAttribute('viewBox'), heatmapViewBox);
  assert.equal(await positionsMap.locator('g[aria-label="Occupancy grid"]').count(), 0);
  const roomPicker = page.getByLabel('Room', { exact: true });
  await roomPicker.selectOption({ label: 'North room' });
  await source.selectOption('physical');
  const markers = positionsMap.locator('g[aria-label="Recorded positions"] circle');
  await markers.first().waitFor();
  assert.deepEqual(await markers.evaluateAll(nodes => nodes.map(node => [
    Number(node.getAttribute('cx')), Number(node.getAttribute('cy')),
  ])), [[-1, 0], [.5, -1]]);
  assert.equal(historyQueries.at(-1).pathname, `/api/dashboard/history/${await roomPicker.inputValue()}`);
  assert.equal(historyQueries.at(-1).searchParams.get('limit'), '1');
  assert.equal(historyQueries.at(-1).searchParams.get('source'), 'physical');

  await source.selectOption('isaacsim');
  await markers.filter({ hasText: '(0, 0) m' }).waitFor();
  assert.equal(await markers.count(), 1);
  await source.selectOption('demo');
  await page.getByText('No readings received for this room and source.').waitFor();
  assert.equal(await markers.count(), 0);
  await source.selectOption('physical');
  await roomPicker.selectOption({ label: 'Fixture room' });
  await page.getByText('No positions were recorded.', { exact: false }).waitFor();
  assert.equal(await markers.count(), 0);
  assert.deepEqual(retiredRequests, []);
  assert.deepEqual(errors, []);
});
