import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';
import { requireValue, text } from '../services/requireValue.mjs';
import { verifyPassword } from '../store.mjs';
import { createClient } from '../store.mjs';

const router = Router();

function sessionHeaders(userId) {
    db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
    const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(hash(token), userId, csrf, Date.now() + 8 * 3_600_000);
    return { csrf, headers: { 'Set-Cookie': `ssd_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secureCookies ? '; Secure' : ''}` } };
  }

router.get('/session', (req, res) => {
    // Not needed because authentication is handled through authenticate middleware
    return res.status(200).json({ user: req.user, csrf: req.csrf, setup_required: false, demo_enabled: demoEnabled });
})

router.post('/setup', (req, res) => {
    const db = req.app.locals.db;

    requireValue(!db.prepare('SELECT id FROM users LIMIT 1').get(), 'Initial setup is already complete.', 409);
    const b = req.json();

    // Recheck after awaiting the body so concurrent setup requests cannot both create accounts.
    requireValue(!db.prepare('SELECT id FROM users LIMIT 1').get(), 'Initial setup is already complete.', 409);
    requireValue(typeof b.password === 'string' && b.password.length >= 12 && b.password.length <= 256, 'Use a password between 12 and 256 characters.');
    requireValue(typeof b.email === 'string' && b.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email), 'Enter a valid email address.');

    const created = createClient(db, { email: b.email, password: b.password, name: text(b.name, 'name'), buildingName: text(b.building_name || 'Sample building', 'building_name'), demo: demoEnabled });
    const session = sessionHeaders(created.userId);
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(created.userId);

    return res.status(201).header(session.headers).json({ 
        user: userPublic(user), 
        csrf: session.csrf 
    });
})

router.post('/login', async (req, res) => {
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
    SELECT id, email, password_hash
    FROM users
    WHERE email = ?
  `).get(email);

  requireValue(
    user && verifyPassword(b.password, user.password_hash),
    'Email or password is incorrect.',
    401
  );

  loginAttempts.delete(attemptKey);

  const session = sessionHeaders(user.id);

  res.set(session.headers);

  return res.status(200).json({
    user: userPublic(user),
    csrf: session.csrf,
  });
});

// Require authentication middleware on this endpoint because session must exist to log out
router.post('/logout', authenticate, (req, res) => { 
    const cookie = req.headers.cookie.split(';').map(s => s.trim()).find(s => s.startsWith('ssd_session=')).slice(12);

    db.prepare(`DELETE 
        FROM sessions 
        WHERE token_hash=?`
    ).run(hash(cookie));

    return res.status(200).headers( { 'Set-Cookie': 'ssd_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' } ).json({ signed_out: true});
})

export default router