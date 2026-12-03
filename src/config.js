const path = require('node:path');
const fs = require('node:fs');

function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const sessionSecret = env.SESSION_SECRET || '';
  const encryptionKey = env.MFA_ENCRYPTION_KEY || '';
  if (sessionSecret.length < 32 || /REPLACE/.test(sessionSecret)) throw new Error('Set a random SESSION_SECRET of at least 32 characters.');
  if (!/^[a-f0-9]{64}$/i.test(encryptionKey)) throw new Error('MFA_ENCRYPTION_KEY must be a random 64-character hex key.');
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:3000');
  if (production && origin.protocol !== 'https:') throw new Error('Production PUBLIC_ORIGIN must use HTTPS.');
  const ssl = env.DB_SSL === 'true' ? {
    rejectUnauthorized: true,
    ca: fs.readFileSync(env.DB_CA_BUNDLE || path.join(__dirname, '../infra/certs/global-bundle.pem'), 'utf8'),
    ...(env.DB_TLS_SERVER_NAME ? { servername: env.DB_TLS_SERVER_NAME } : {}),
  } : false;
  if (production && !ssl) throw new Error('Production PostgreSQL requires DB_SSL=true.');
  const connection = env.DATABASE_URL ? { connectionString: env.DATABASE_URL, ssl } : {
    host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME,
    user: env.DB_USER, password: env.DB_PASSWORD, ssl,
  };
  if (!env.DATABASE_URL && (!env.DB_HOST || !env.DB_NAME || !env.DB_USER || !env.DB_PASSWORD)) throw new Error('Configure DATABASE_URL or the DB_HOST/DB_NAME/DB_USER/DB_PASSWORD variables.');
  const storageDriver = env.STORAGE_DRIVER || 'local';
  if (!['local', 's3'].includes(storageDriver)) throw new Error('STORAGE_DRIVER must be local or s3.');
  if (production && storageDriver !== 's3') throw new Error('Production photo storage requires S3.');
  if (storageDriver === 's3' && !env.S3_BUCKET) throw new Error('Set S3_BUCKET.');
  return {
    production, port: Number(env.PORT || 3000), origin: origin.origin, sessionSecret,
    encryptionKey: Buffer.from(encryptionKey, 'hex'), connection, storageDriver,
    uploadDirectory: path.resolve(env.UPLOAD_DIRECTORY || '.local/uploads'),
    awsRegion: env.AWS_REGION || 'us-east-2', s3Bucket: env.S3_BUCKET,
    databaseRecoveryFunction: env.DATABASE_RECOVERY_FUNCTION || '',
    emergencyRecoveryFunction: env.EMERGENCY_RECOVERY_FUNCTION || '',
    emergencyRecoveryUrl: env.EMERGENCY_RECOVERY_URL || '',
    databaseRecoveryLiveEnabled: env.DATABASE_RECOVERY_LIVE_ENABLED === 'true',
    databaseRecoveryMaintenance: env.DATABASE_RECOVERY_MAINTENANCE === 'true',
    trustProxy: production ? Number(env.TRUST_PROXY_HOPS || 2) : false,
    // Optional online donations (src/donations.js). Without a secret key, the Give box uses the donor inquiry form.
    stripeSecretKey: env.STRIPE_SECRET_KEY || '', stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    githubAppId: env.SITE_GITHUB_APP_ID || '', githubInstallationId: env.SITE_GITHUB_INSTALLATION_ID || '',
    githubAppPrivateKey: env.SITE_GITHUB_APP_PRIVATE_KEY || '', siteDeployEnabled: env.SITE_DEPLOY_ENABLED === 'true',
  };
}
module.exports = { loadConfig };
