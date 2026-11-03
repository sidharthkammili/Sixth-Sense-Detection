import express from 'express';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { existsSync } from 'node:fs';

import { openStore } from './store.mjs';

import sessionRouter from './routes/session.mjs';
import telemetryRouter from './routes/telemetry.mjs';
import buildingsRouter from './routes/buildings.mjs';
import roomsRouter from './routes/rooms.mjs';
import sensorsRouter from './routes/sensors.mjs';
import dashboardRouter from './routes/dashboard.mjs';
import alertsRouter from './routes/alerts.mjs';
import demoRouter from './routes/demo.mjs';
import clusterRouter from './routes/clusters.mjs';

import { authenticate } from './middleware/auth.mjs';
import { errorHandler } from './middleware/error-handler.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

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
    if (req.get('origin') && !['GET', 'HEAD'].includes(req.method)) {
      try {
        if (new URL(req.get('origin')).host !== req.get('host')) {
          const error = new Error('Cross-origin requests are not allowed.');
          error.status = 403;
          return next(error);
        }
      } catch {
        const error = new Error('Invalid Origin header.');
        error.status = 400;
        return next(error);
      }
    }
    next();
  });

  app.use(express.json({ limit: '7500000' }));
  app.use((req, res, next) => {
    if (req.body !== undefined && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
      const error = new Error('A JSON object is required.');
      error.status = 400;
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

  // Serve static client
  app.use(express.static(resolve(root, 'frontend/public'), {
    index: 'index.html',
    dotfiles: 'ignore',
    fallthrough: true,
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  // Unknown requests and errors must be handled last.
  app.use((req, res, next) => {
    const error = new Error('Endpoint not found.');
    error.status = 404;
    next(error);
  });

  app.use(errorHandler);

  return { app, db };
}