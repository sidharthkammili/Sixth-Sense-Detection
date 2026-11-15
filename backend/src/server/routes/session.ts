import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../middleware/auth.js';
import { requireValue, text } from '../services/requireValue.js';
import {
  verifyPassword,
  hash,
  createInitialSetup
} from '../store.js';

import type { Response, Request, NextFunction } from 'express';

import { type SessionResponse, type SetupPostRequest, type SetupPostResponse , type LoginPostRequest, type LoginPostResponse, type LogoutPostRequest, type LogoutPostResponse, SetupPostRequestSchema } from '@ssd/contracts';

import type { User } from '@ssd/contracts';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import { HttpError } from '../../types/errors/http-error.js';
import { parse } from 'node:path';

const router = Router();

interface UserRow {
  id: UUID;
  name: string;
  email: string;
  password_hash: string;
}

/*
    User has this error: Parameter 'user' implicitly has an 'any' type.
    How do we fix that? We can fix that by defining a type for the user parameter. For example, we can define an interface for the user object and use it as the type for the user parameter. Here's how we can do that:
*/


// function userPublic(user: User | null): User | null {
//     return user
//   ? {
//       id: user.id,
//       name: user.name,
//       email: user.email
//     }
//   : null;
// }

function sessionHeaders(userId: UUID, secureCookies: boolean, db: DatabaseSync) {
    db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
    const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(hash(token), userId, csrf, Date.now() + 8 * 3_600_000);
    return { csrf, headers: { 'Set-Cookie': `ssd_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secureCookies ? '; Secure' : ''}` } };
  }

router.get('/session', optionalAuthenticate, (req : Request, res : Response<SessionResponse>) => {
    const db = req.app.locals.db;

    const setupRequired = !db
        .prepare('SELECT id FROM users LIMIT 1')
        .get();

    

    
    return res.status(200).json({
        user: req.user ? req.user : null,
        csrf: req.csrf,
        setup_required: setupRequired,
        demo_enabled: req.app.locals.demoEnabled
    });
});

router.post('/setup', (req : Request<SetupPostRequest>, res : Response<SetupPostResponse>, next : NextFunction) => {
  const db = req.app.locals.db;

  try {
    const parsedBody = SetupPostRequestSchema.safeParse(req.body);

    if(!parsedBody.success){
      throw new HttpError(403, "Invlaid Request Format");
    }

    const b = parsedBody.data;

    requireValue(
      typeof b.email === 'string' &&
      b.email.length <= 254 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email),
      'Enter a valid email address.',
      403
    );

    console.log("Before Initial Setup");

    const created = createInitialSetup(
      text(b.name, 'name'),
      db,
      b.email,
      b.password,
      text(b.building_name || 'Sample building', 'building_name'),
      req.app.locals.demoEnabled
    );

    console.log("After Initial Setup");

    const session = sessionHeaders(
      created.userId,
      req.app.locals.secureCookies,
      db
    );

    console.log("Before Check");

    const user = db.prepare(`
      SELECT id, name, email
      FROM users
      WHERE id = ?
    `).get(created.userId) as unknown as User | undefined;

    console.log("After check");

    requireValue(user, 'User not found after creation.', 500);

    return res
      .status(201)
      .header(session.headers)
      .json({
        user: user,
        csrf: session.csrf
      });
  } catch (error) {
    if (
      error instanceof Error && error.message ===
      'Initial setup is already complete.'
    ) {
      throw new HttpError(409, 'Initial setup is already complete.');
    }

    return next(error);
  }
});

router.post('/login', async (req : Request<LoginPostRequest>, res : Response<LoginPostResponse>) => {
  const loginAttempts = req.app.locals.loginAttempts;
  const db = req.app.locals.db;
  const b = req.body ?? {};

  const email = text(b.email, 'email', 254).toLowerCase();

  requireValue(
    typeof b.password === 'string' && b.password.length <= 256,
    'Invalid credentials.',
    401
  );

  const attemptKey = `${req.socket.remoteAddress}:${email}`;
  const prior = loginAttempts.get(attemptKey);

  const attempt =
    prior && Date.now() - prior.start < 900_000
      ? prior
      : { count: 0, start: Date.now() };

  requireValue(
    attempt.count < 10,
    'Too many attempts. Try again in 15 minutes.',
    429
  );

  attempt.count++;
  loginAttempts.set(attemptKey, attempt);

  if (loginAttempts.size > 1000) {
    for (const [key, value] of loginAttempts) {
      if (Date.now() - value.start >= 900_000) {
        loginAttempts.delete(key);
      }
    }
  }

  const user = db.prepare(`
    SELECT id, email, name, password_hash
    FROM users
    WHERE email = ?
  `).get(email) as unknown as UserRow | undefined;

  //TODO whats wrong with this? I get this error: Property 'password_hash' does not exist on type '{ id: string; name: string; email: string; }'.

  requireValue(
    user && verifyPassword(b.password, user.password_hash),
    'Email or password is incorrect.',
    401
  );

  loginAttempts.delete(attemptKey);

  const session = sessionHeaders(user.id, req.app.locals.secureCookies, db);

  res.set(session.headers);

  return res.status(200).json({
    user: user,
    csrf: session.csrf,
  });
});

// Require authentication middleware on this endpoint because session must exist to log out
router.post('/logout', authenticate, (req : Request<LogoutPostRequest>, res : Response<LogoutPostResponse>) => {
  const db = req.app.locals.db;

  const cookie = req.headers.cookie
    ?.split(';')
    .map(s => s.trim())
    .find(s => s.startsWith('ssd_session='))
    ?.slice('ssd_session='.length);

  if (cookie) {
    db.prepare(`
      DELETE FROM sessions
      WHERE token_hash = ?
    `).run(hash(cookie));
  }

  return res
    .status(200)
    .set({
      'Set-Cookie':
        'ssd_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'
    })
    .json({
      signed_out: true
    });
});

export default router