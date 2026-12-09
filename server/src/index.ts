import { notifyMonthlyRenewals } from './services/renewals.js';
import { config } from './config.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';

runMigrations();
if (!config.isProduction) {
  seedDatabase();
}

function checkRenewals() {
  try { notifyMonthlyRenewals(); } catch (error) { console.error('Monthly renewal check failed', error); }
}
checkRenewals();
setInterval(checkRenewals, 60 * 60 * 1000).unref();

const app = createApp();
app.listen(config.port, () => {
  console.log(`${config.appName} API listening on ${config.appUrl} (TZ=${config.timezone})`);
});
