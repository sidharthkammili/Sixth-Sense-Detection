import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/app.mjs';

const httpFetch = globalThis.fetch;

export async function workspace() {
  const directory = mkdtempSync(join(tmpdir(), 'ssd-cluster-'));
  let application, server, base;
  const auth = {};
  async function start() {
    application = createApplication({ dataDir: directory, demoEnabled: false, secureCookies: false });
    server = createServer(application.app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  const request = async (path, method = 'GET', body, credentials = auth, extraHeaders = {}) => {
    const response = await httpFetch(base + path, { method, headers: {
      'Content-Type': 'application/json', ...(credentials.cookie ? { Cookie: credentials.cookie } : {}),
      ...(credentials.csrf ? { 'X-CSRF-Token': credentials.csrf } : {}), ...extraHeaders,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
  };
  await start();
  const setup = await request('/api/setup', 'POST', { name: 'Cluster tester', email: 'cluster@example.com', password: 'cluster-test-password', building_name: 'Cluster building' });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  Object.assign(auth, { cookie: setup.cookie, csrf: setup.data.csrf });
  const building = (await request('/api/buildings')).data.buildings[0];
  const room = async (name = 'Cluster room') => {
    const result = await request('/api/rooms', 'POST', { building_id: building.id, name, capacity: 10, restricted: false, x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
    assert.equal(result.status, 201); return result.data.room;
  };
  return { request, auth, directory, building, room, get db() { return application.db; },
    async restart() { await new Promise(resolve => server.close(resolve)); application.db.close(); await start(); },
    async close() { await new Promise(resolve => server.close(resolve)); application.db.close(); rmSync(directory, { recursive: true, force: true }); },
  };
}
export const pose = (type = 'thermal', rotation = 0) => ({ type, x: 0.4, y: 0.6, rotation });
