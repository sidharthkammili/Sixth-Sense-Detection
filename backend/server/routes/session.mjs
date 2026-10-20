import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';
import { requireValue } from '../services/requireValue.mjs';
import { createClient } from '../store.mjs';

const router = Router();

function sessionHeaders(userId) {
    db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
    const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(hash(token), userId, csrf, Date.now() + 8 * 3_600_000);
    return { csrf, headers: { 'Set-Cookie': `ssd_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secureCookies ? '; Secure' : ''}` } };
  }

router.get('/session', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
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
    
    res.status = 201
    res.json = { user: userPublic(user), csrf: session.csrf }
    res.header = session.headers
})

router.post('/login', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

// Require authentication middleware on this endpoint because session must exist to log out
router.post('/logout', authenticate, (req, res) => { 
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router