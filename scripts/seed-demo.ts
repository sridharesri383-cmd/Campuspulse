process.env.DEMO_MODE = '1';

const { config } = await import('../server/config');
const { extendDemoSample, seed } = await import('../server/seed');
const { hasRecords, Store } = await import('../server/store');

if (!config.demo) throw new Error('Demo generation can only run in demo mode.');
const store = new Store(config.dataFile);
if (hasRecords(store.data) && !store.data.demoData)
  throw new Error('Refusing to generate into an unmarked database. Choose a clean DEMO_DATA_FILE.');
if (store.data.users.length) extendDemoSample(store);
else seed(store);
console.log(`Demo data is ready: ${config.dataFile}`);

export {};
