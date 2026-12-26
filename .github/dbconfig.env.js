// Database settings for the build of the testing deploy (deploy-testing.yml): the same shape and the
// same variables as the dbconfig.js of the testing server, which only reads the environment.
// Without values here: the server gives them at runtime from its own .env.
const sqlConfig = {
  user: `${process.env.SAPSENDSQL_USER}`,
  password: `${process.env.SAPSENDSQL_PASS}`,
  database: `${process.env.SAPSENDSQL_BD}`,
  server: `${process.env.SAPSENDSQL_SERVER}`,
  port: Number(process.env.SAPSENDSQL_PORT || 1433),
  options: {
    encrypt: false,
    trustServerCertificate: false,
  },
};
const buildMssqlConfig = () => ({ ...sqlConfig, options: { ...sqlConfig.options } });
const getDatabaseConfigKey = () => `${sqlConfig.server}/${sqlConfig.database}`;
const resolveConnection = () => sqlConfig;

module.exports = sqlConfig;
module.exports.buildMssqlConfig = buildMssqlConfig;
module.exports.getDatabaseConfigKey = getDatabaseConfigKey;
module.exports.resolveConnection = resolveConnection;
