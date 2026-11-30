require('dotenv').config({ quiet: true });
const { createApp } = require('./src/app');
const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');

const config = loadConfig();
const db = createDatabase(config);
const { app, sessionStore } = createApp({ config, db });
const server = app.listen(config.port, config.production ? '0.0.0.0' : '127.0.0.1', () => console.log(`SRCA listening on port ${config.port}`));
async function shutdown() {
  server.close(async () => {
    await sessionStore.close();
    await db.destroy();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
