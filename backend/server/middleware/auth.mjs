import { hash } from '../store.mjs';

function findSession(req) {
    const db = req.app.locals.db;

    const cookie = req.headers.cookie
        ?.split(';')
        .map(s => s.trim())
        .find(s => s.startsWith('ssd_session='))
        ?.slice('ssd_session='.length);

    if (!cookie || cookie.length >= 200) {
        return null;
    }

    return db.prepare(`
        SELECT sessions.csrf, sessions.expires_at, users.*
        FROM sessions
        JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ?
          AND sessions.expires_at > ?
    `).get(hash(cookie), Date.now()) ?? null;
}

export function optionalAuthenticate(req, res, next) {
    try {
        const session = findSession(req);

        req.user = session;
        req.csrf = session?.csrf ?? null;

        return next();
    } catch (error) {
        return next(error);
    }
}

export function authenticate(req, res, next) {
    try {
        const session = findSession(req);

        if (!session) {
            const error = new Error(
                'Please sign in or refresh your session.'
            );
            error.status = 401;
            throw error;
        }

        if (
            !['GET', 'HEAD'].includes(req.method) &&
            req.get('x-csrf-token') !== session.csrf
        ) {
            const error = new Error(
                'Refresh the page and try again.'
            );
            error.status = 403;
            throw error;
        }

        req.user = session;
        req.csrf = session.csrf;

        return next();
    } catch (error) {
        return next(error);
    }
}