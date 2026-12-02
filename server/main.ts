import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app';
import { config, DEMO_PASSWORD } from './config';
import { hashPassword } from './security';
import { extendDemoSample, seed } from './seed';
import { hasRecords, newId, Store } from './store';

if (!config.demo && /demo/i.test(path.basename(config.dataFile)))
  throw new Error('Production cannot use the demo data file.');
const store = new Store(config.dataFile);
if (!config.demo && store.data.demoData)
  throw new Error('Production cannot load data created by demo mode. Configure a separate production DATA_FILE.');
if (config.demo && hasRecords(store.data) && !store.data.demoData)
  throw new Error('Refusing to load unmarked records into demo mode. Choose a clean DEMO_DATA_FILE so real records stay isolated.');
if (!store.data.users.length) {
  if (config.demo) seed(store);
  else {
    const { ADMIN_ID, ADMIN_PASSWORD } = process.env;
    if (!ADMIN_ID || (ADMIN_PASSWORD?.length ?? 0) < 12)
      throw new Error('First run: set ADMIN_ID and ADMIN_PASSWORD (at least 12 characters) to create the administrator.');
    store.data.users.push({ id: newId(), role: 'ADMIN', status: 'ACTIVE', loginId: ADMIN_ID.toUpperCase(), name: 'Administrator', passwordHash: hashPassword(ADMIN_PASSWORD!) });
    store.log('system', 'ADMIN_CREATED', ADMIN_ID.toUpperCase());
    store.flush();
  }
}
if (config.demo && store.data.users.length) extendDemoSample(store);
const webDir = path.resolve('web/dist');
if (!fs.existsSync(webDir)) console.warn('web/dist is missing. Run "npm run build" first.');
const app = createApp(store, { webDir });
setInterval(app.sweep, 10_000);
app.server.listen(config.port, config.host, () => {
  console.log(`CampusPulse running at http://localhost:${config.port}`);
  if (config.demo) console.log(`Demo mode. Password for all demo accounts: ${DEMO_PASSWORD}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { store.flush(); process.exit(0); });
