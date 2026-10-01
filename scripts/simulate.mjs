import { randomUUID } from 'node:crypto';
import '../server/index.mjs';
const args = process.argv.slice(2);
const arg = name => args[args.indexOf(name) + 1];
if (!args.includes('--room') || !args.includes('--sensor') || !process.env.SSD_SENSOR_KEY) {
  console.error('Set SSD_SENSOR_KEY in your local .env, then run: npm run simulate -- --room ROOM_ID --sensor SENSOR_ID --count 1 [--entry] [--source isaac_sim]');
  process.exit(1);
}
const count = Number(args.includes('--count') ? arg('--count') : 1);
if (!Number.isInteger(count) || count < 0) { console.error('Count must be a nonnegative integer.'); process.exit(1); }
const payload = { event_id: randomUUID(), room_id: arg('--room'), sensor_id: arg('--sensor'), source: args.includes('--source') ? arg('--source') : 'isaac_sim', captured_at: new Date().toISOString(), present: count > 0, count, confidence: null, calibrated: false, duration_seconds: 5, event_type: args.includes('--entry') ? 'entry' : 'reading' };
const response = await fetch(`${process.env.SSD_SERVER_URL || 'http://127.0.0.1:8080'}/api/telemetry`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sensor-Key': process.env.SSD_SENSOR_KEY }, body: JSON.stringify(payload) });
console.log(await response.json());
if (!response.ok) process.exitCode = 1;
