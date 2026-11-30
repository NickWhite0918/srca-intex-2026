const knex = require('knex');
const path = require('node:path');
function createDatabase(config) {
  return knex({ client: 'pg', connection: config.connection, pool: { min: 0, max: 10 },
    migrations: { directory: path.join(__dirname, '../db/migrations') } });
}
module.exports = { createDatabase };
