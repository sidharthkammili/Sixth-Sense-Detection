import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionResponseSchema, LoginPostResponseSchema } from '@ssd/contracts';
import { verifyPassword } from '../server/store.js';
import { workspace } from './helpers/workspace.mjs';

test('setup, login, restored sessions and logout use public users and protected cookies', async t => {
  const w = await workspace(t);
  const saved = w.db.prepare('SELECT * FROM users').get();
  assert.equal(saved.name, w.account.name);
  assert.equal(saved.email, w.account.email);
  assert.ok(verifyPassword(w.account.password, saved.password_hash));
  assert.equal(Object.hasOwn(w.setup.body.user, 'password_hash'), false);
  assert.match(w.setup.headers.get('set-cookie'), /HttpOnly/);
  assert.match(w.setup.headers.get('set-cookie'), /SameSite=Strict/);
  const login = await w.request('/api/login', 'POST', { email: w.account.email, password: w.account.password }, {});
  assert.equal(login.status, 200);
  assert.equal(Object.hasOwn(login.body.user, 'password_hash'), false);
  assert.ok(LoginPostResponseSchema.safeParse(login.body).success);
  const auth = { cookie: login.headers.get('set-cookie').split(';')[0], csrf: login.body.csrf };
  const session = await w.request('/api/session', 'GET', undefined, auth);
  assert.ok(SessionResponseSchema.safeParse(session.body).success);
  assert.equal(session.body.user.id, saved.id);
  assert.equal((await w.request('/api/logout', 'POST', {}, { cookie: auth.cookie })).status, 403);
  assert.equal((await w.request('/api/logout', 'POST', {}, auth, { Origin: 'https://unrelated.invalid' })).status, 403);
  assert.equal((await w.request('/api/logout', 'POST', {}, auth)).status, 200);
  assert.equal((await w.request('/api/buildings', 'GET', undefined, auth)).status, 401);
  assert.equal((await w.request('/api/login', 'POST', { email: w.account.email, password: 'incorrect test value' }, {})).status, 401);
});
