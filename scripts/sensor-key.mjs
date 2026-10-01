import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { root } from '../server/index.mjs';
import { openStore, hash, verifyPassword } from '../server/store.mjs';
import { readPassword } from './password.mjs';
const [email] = process.argv.slice(2);
if (!email) { console.error('Usage: npm run sensor-key -- client@example.com'); process.exit(1); }
const db = openStore(resolve(root, process.env.SSD_DATA_DIR || 'data'));
try {
  const user = db.prepare('SELECT client_id,password_hash FROM users WHERE email=?').get(email.toLowerCase());
  if (!user || !verifyPassword(await readPassword(), user.password_hash)) throw new Error('Invalid credentials.');
  const key = randomBytes(32).toString('base64url');
  db.prepare('UPDATE clients SET sensor_key_hash=? WHERE id=?').run(hash(key), user.client_id);
  console.log('New sensor key (replaces the previous key). Store it in the local sensor adapter, not in browser code:\n' + key);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { db.close(); }
