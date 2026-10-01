import { resolve } from 'node:path';
import { root } from '../server/index.mjs';
import { openStore, createClient } from '../server/store.mjs';
import { readPassword } from './password.mjs';
const [email, name = 'Client', buildingName = 'Client building'] = process.argv.slice(2);
if (!email) { console.error('Usage: npm run create-client -- client@example.com "Client name" "Building name"'); process.exit(1); }
const db = openStore(resolve(root, process.env.SSD_DATA_DIR || 'data'));
try {
  createClient(db, { email, name, buildingName, password: await readPassword(), demo: process.env.SSD_DEMO_ENABLED !== 'false' });
  console.log(`Account created for ${email}. This client has an isolated building workspace.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { db.close(); }
