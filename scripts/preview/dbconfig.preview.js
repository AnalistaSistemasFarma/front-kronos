// Database settings of the preview: always the local SQL gateway (sql-gateway.mjs), without credentials.
const server = '127.0.0.1';
const port = Number(process.env.PREVIEW_SQL_PORT);
const sqlConfig = {
  server,
  port,
  database: 'preview',
  user: 'preview',
  password: 'preview',
  options: { encrypt: false, trustServerCertificate: true },
};
const buildMssqlConfig = () => ({ ...sqlConfig, options: { ...sqlConfig.options } });
const resolveConnection = () => sqlConfig;
const getDatabaseConfigKey = () => `${server}:${port}/preview`;
const buildDatabaseUrl = () => process.env.DATABASE_URL;

module.exports = sqlConfig;
module.exports.buildMssqlConfig = buildMssqlConfig;
module.exports.resolveConnection = resolveConnection;
module.exports.getDatabaseConfigKey = getDatabaseConfigKey;
module.exports.buildDatabaseUrl = buildDatabaseUrl;
