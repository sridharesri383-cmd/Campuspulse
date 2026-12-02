process.env.DEMO_MODE = '1';

const { config } = await import('../server/config');
const { seed } = await import('../server/seed');
const { emptyData, hasRecords, Store } = await import('../server/store');

if (!config.demo) throw new Error('Demo reset can only run in demo mode.');
const store = new Store(config.dataFile);
if (hasRecords(store.data) && !store.data.demoData)
  throw new Error('Refusing to reset an unmarked database. Choose a dedicated demo file before resetting.');
store.data = emptyData();
seed(store);
console.log(`Reset and regenerated isolated demo data: ${config.dataFile}`);

export {};
