import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApplication } from '../../server/app.js';

export async function workspace(t, options = {}) {
  const temporaryRoot = resolve(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, 'ssd-regression-'));
  const { prepareStore, ...applicationOptions } = options;
  prepareStore?.(directory);
  const application = createApplication({ dataDir: directory, demoEnabled: false, secureCookies: false, ...applicationOptions });
  const server = application.app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    application.db.close();
    const target = resolve(directory);
    if (target.startsWith(temporaryRoot + '/') || target.startsWith(temporaryRoot + '\\')) {
      if (basename(target).startsWith('ssd-regression-')) rmSync(target, { recursive: true, force: true });
    }
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = {};
  const request = async (path, method = 'GET', body, credentials = auth, headers = {}) => {
    const response = await fetch(base + path, { method, headers: {
      'Content-Type': 'application/json',
      ...(credentials.cookie ? { Cookie: credentials.cookie } : {}),
      ...(credentials.csrf ? { 'X-CSRF-Token': credentials.csrf } : {}), ...headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers,
      body: response.headers.get('content-type')?.includes('json')
        ? await response.json() : Buffer.from(await response.arrayBuffer()) };
  };
  const account = { name: 'Regression owner', email: 'owner@example.com', password: randomBytes(24).toString('base64url') };
  const setup = await request('/api/setup', 'POST', account);
  if (setup.status !== 201) throw new Error(`Isolated setup failed with HTTP ${setup.status}.`);
  Object.assign(auth, { cookie: setup.headers.get('set-cookie')?.split(';')[0], csrf: setup.body.csrf });
  const buildings = await request('/api/buildings');
  const room = async (overrides = {}) => {
    const result = await request('/api/rooms', 'POST', { building_id: buildings.body.buildings[0].id,
      name: 'Regression room', capacity: 10, restricted: false, x: 0.1, y: 0.1, width: 0.4, length: 0.6, height: 0.4, ...overrides });
    if (result.status !== 201) throw new Error(`Room fixture failed with HTTP ${result.status}.`);
    return result.body.room;
  };
  return { ...application, directory, base, auth, account, setup, request, room, building: buildings.body.buildings[0] };
}

// Explicit test poses; these values are never production defaults or sensor measurements.
export const pose = (type = 'thermal', rotation = 90) => ({ type, x: 0.4, y: 0.2, z: 0.3, pitch: 10, rotation });
