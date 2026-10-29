// New index uses app.mjs

import { createApplication } from './app.mjs';

const { app, db } = createApplication();

const host = process.env.SSD_HOST || '127.0.0.1';
const port = Number(process.env.SSD_PORT || 8080);

const server = app.listen(port, host, () => {
  console.log(
    `Sixth Sense Detection: http://${host}:${port}\n` +
    'Create your first client account in the browser. ' +
    'Data stays in the local data directory.'
  );
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;

process.on('SIGINT', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});