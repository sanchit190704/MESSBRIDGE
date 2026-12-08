import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';

runMigrations();
if (!config.isProduction) {
  seedDatabase();
}

const app = createApp();
app.listen(config.port, () => {
  console.log(`${config.appName} API listening on ${config.appUrl} (TZ=${config.timezone})`);
});
