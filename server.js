require('dotenv').config({ quiet: true });
const { createApp } = require('./src/app');
const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');
const { startWorker } = require('./src/communications');

const config = loadConfig();
const db = createDatabase(config);
const { app, sessionStore } = createApp({ config, db });
const idle = async () => {};
const stopNotifications = config.databaseRecoveryMaintenance ? idle : startWorker(db, config);
const stopCustomerMessages = config.databaseRecoveryMaintenance ? idle : require('./src/customer-messages').startWorker(db, config);
const server = app.listen(config.port, config.production ? '0.0.0.0' : '127.0.0.1', () => console.log(`SRCA listening on port ${config.port}`));
async function shutdown() {
  server.close(async () => {
    await stopNotifications();
    await stopCustomerMessages();
    await sessionStore.close();
    await db.destroy();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
