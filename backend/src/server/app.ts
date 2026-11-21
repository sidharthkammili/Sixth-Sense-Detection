import express from 'express';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { existsSync } from 'node:fs';

import { openStore } from './store.js';
import { HttpError } from '../types/errors/http-error.js';

import sessionRouter from './routes/session.js';
import telemetryRouter from './routes/telemetry.mjs';
import buildingsRouter from './routes/buildings.js';
import roomsRouter from './routes/rooms.js';
import sensorsRouter from './routes/sensors.js';
import dashboardRouter from './routes/dashboard.js';
import alertsRouter from './routes/alerts.js';
import demoRouter from './routes/demo.mjs';
import clusterRouter from './routes/clusters.js';

import { authenticate } from './middleware/auth.js';
import { errorHandler } from './middleware/error-handler.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function createApplication({
  dataDir = resolve(root, process.env.SSD_DATA_DIR || 'data'),
  demoEnabled = process.env.SSD_DEMO_ENABLED !== 'false',
  secureCookies = process.env.SSD_SECURE_COOKIES === 'true',
} = {}) {
  const db = openStore(dataDir);
  const app = express();

  // Shared configuration for routes and middleware.
  app.locals.db = db;
  app.locals.loginAttempts = new Map();
  app.locals.demoSteps = new Map();
  app.locals.demoEnabled = demoEnabled;
  app.locals.secureCookies = secureCookies;

  // Security headers from the original server.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; " +
      "style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; connect-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    );
    next();
  });

  app.use((req, res, next) => {
    const origin = req.get('origin');
    const host = req.get('host');
    if (origin && !['GET', 'HEAD'].includes(req.method)) {
      try {
        if (new URL(origin).host !== host) {
          const error = new HttpError(403, 'Cross-origin requests are not allowed.');
          return next(error);
        }
      } catch {
        const error = new HttpError(400, 'Invalid Origin header.')
        return next(error);
      }
    }
    next();
  });

  app.use(express.json({ limit: '7500000' }));
  app.use((req, res, next) => {
    if (req.body !== undefined && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
      const error = new HttpError(400, 'A JSON object is required.');

      return next(error);
    }
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  // Mount endpoint groups.
  app.use('/api', sessionRouter);
  app.use('/api', telemetryRouter);

  app.use('/api', authenticate); // Routers created after this use authentication middleware on all endpoints

  app.use('/api', buildingsRouter);
  app.use('/api', roomsRouter);
  app.use('/api', sensorsRouter);
  app.use('/api', dashboardRouter);
  app.use('/api', alertsRouter);
  app.use('/api', demoRouter);
  app.use('/api', clusterRouter);

  // Serve the built dashboard when present. The legacy client remains available
  // for existing backend-only builds.
  const frontend = resolve(root, 'frontend/dist');
  app.use(express.static(existsSync(resolve(frontend, 'index.html')) ? frontend : resolve(root, 'frontend/src/public'), {
    index: 'index.html',
    dotfiles: 'ignore',
    fallthrough: true,
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  // Unknown requests and errors must be handled last.
  app.use((req, res, next) => {
    console.log("Endpoint not found for " + req.path);
    next(new HttpError(404, 'Endpoint not found.'));
  });

  app.use(errorHandler);

  return { app, db };
}
