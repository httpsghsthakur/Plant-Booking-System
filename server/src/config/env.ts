import dotenv from 'dotenv';
dotenv.config();

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL ?? '',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  authSecret: (() => {
    const secret = process.env.AUTH_SECRET ?? 'dev-only-secret-change-in-production-32chars';
    if (process.env.NODE_ENV === 'production' && (!process.env.AUTH_SECRET || secret.length < 32 || secret.includes('dev-only'))) {
      throw new Error('FATAL: AUTH_SECRET must be set to a strong >=32-character secret in production.');
    }
    return secret;
  })(),
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'kgn_session',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 168),
  mfaIssuer: process.env.MFA_ISSUER ?? 'Kishtwar Gold Nuts LLP',
  s3Endpoint: process.env.S3_ENDPOINT ?? '',
  s3Region: process.env.S3_REGION ?? 'ap-south-1',
  s3Bucket: process.env.S3_BUCKET ?? 'kgnuts-private-assets',
  awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID ?? '',
  awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? '',
  s3ForcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  maxProofUploadBytes: Number(process.env.MAX_PROOF_UPLOAD_BYTES ?? 10 * 1024 * 1024),
  emailProvider: process.env.EMAIL_PROVIDER ?? 'disabled',
  emailFrom: process.env.EMAIL_FROM ?? 'Kishtwar Gold Nuts LLP <no-reply@kishtwargoldnuts.example>',
  smtpHost: process.env.SMTP_HOST ?? '',
  smtpPort: Number(process.env.SMTP_PORT ?? 1025),
  smtpUser: process.env.SMTP_USER ?? '',
  smtpPass: process.env.SMTP_PASS ?? '',
  whatsappProvider: process.env.WHATSAPP_PROVIDER ?? 'disabled',
  smsProvider: process.env.SMS_PROVIDER ?? 'disabled',
  plantiqIntegrationEnabled: process.env.PLANTIQ_INTEGRATION_ENABLED === 'true',
};
