import { timingSafeEqual } from 'node:crypto';
import { hash } from '../store.js';
import { Request } from 'express';
import { HttpError } from '../../types/errors/http-error.js';
import { NextFunction } from 'express-serve-static-core';

import type { RequestHandler } from 'express';

function findSession(req: Request) {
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
        SELECT
            sessions.user_id,
            sessions.csrf,
            sessions.expires_at,
            users.name,
            users.email
        FROM sessions
        JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ?
          AND sessions.expires_at > ?
    `).get(hash(cookie), Date.now()) ?? null;
}

function safeEqual(a: unknown, b: unknown) {
    if (typeof a !== 'string' || typeof b !== 'string') {
        return false;
    }

    const left = Buffer.from(a);
    const right = Buffer.from(b);

    return left.length === right.length &&
        timingSafeEqual(left, right);
}

export const optionalAuthenticate: RequestHandler = (req, res, next) => {
    try {
        const session = findSession(req);

        req.user = session
            ? {
                id: session.user_id,
                name: session.name,
                email: session.email,
            }
            : null;

        req.csrf = session?.csrf ?? null;

        return next();
    } catch (error) {
        return next(error);
    }
}

export const authenticate: RequestHandler = (req, res, next) => {
    try {
        const session = findSession(req);

        if (!session) {
            const error = new HttpError(
                401,
                'Please sign in or refresh your session.'
            );
            throw error;
        }

        if (
            !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
            !safeEqual(req.get('x-csrf-token'), session.csrf)
        ) {
            const error = new HttpError(
                403,
                'Refresh the page and try again.'
            );
            throw error;
        }

        req.user = {
            id: session.user_id,
            name: session.name,
            email: session.email,
        };

        req.csrf = session.csrf;

        return next();
    } catch (error) {
        return next(error);
    }
}

export const authenticateCluster: RequestHandler = (req, res, next) => {
    try {
        const db = req.app.locals.db;
        const credential = req.get('x-cluster-key');

        if (
            typeof credential !== 'string' ||
            credential.length === 0 ||
            credential.length > 200
        ) {
            const error = new HttpError(
                401,
                'Invalid cluster credentials.'
            );
            console.log("Invalid Cluster Identifier Type");
            throw error;
        }

        const cluster = db.prepare(`
            SELECT id, cluster_identifier, room_id
            FROM clusters
            WHERE cluster_identifier = ?
              AND enabled = 1
        `).get(credential); // Use cluster-identifier as credential, will be replaced if there's time

        if (!cluster) {
            const error = new HttpError(
                401,
                'Invalid cluster credentials.'
            );
            console.log("Cluster Identifier not in database");
            throw error;
        }

        req.cluster = cluster;

        return next();
    } catch (error) {
        return next(error);
    }
}