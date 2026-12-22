import { seedDataset } from '../packages/core/src/index';

seedDataset()
  .then((summary) => {
    console.log('Seed complete:', JSON.stringify(summary, null, 2));
  })
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
