import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createUser } from '../server/store.js';
import { workspace } from './helpers/workspace.mjs';

test('floor-plan retrieval distinguishes absent images from authenticated image bytes', async t => {
  const w = await workspace(t);
  const path = `/api/floor-plan?building_id=${w.building.id}`;
  assert.equal((await w.request(path)).status, 404);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ZkAAAAASUVORK5CYII=', 'base64');
  const body = { building_id: w.building.id, type: 'image/png', data: bytes.toString('base64') };
  assert.equal((await w.request('/api/floor-plan', 'POST', body)).status, 200);
  const image = await w.request(path);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /^image\/png/);
  assert.deepEqual(image.body, bytes);
  assert.equal((await w.request(path, 'GET', undefined, {})).status, 401);
  const password = randomBytes(24).toString('base64url');
  const user = createUser(w.db, 'Viewer', 'viewer@example.com', password);
  w.db.prepare('INSERT INTO user_buildings VALUES (?,?,?)').run(user.userId, w.building.id, 'viewer');
  const login = await w.request('/api/login', 'POST', { email: 'viewer@example.com', password }, {});
  const auth = { cookie: login.headers.get('set-cookie').split(';')[0], csrf: login.body.csrf };
  assert.equal((await w.request('/api/floor-plan', 'POST', body, auth)).status, 403);
});
