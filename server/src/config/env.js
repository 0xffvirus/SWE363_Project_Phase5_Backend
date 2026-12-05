// Reads settings from environment variables (.env in development). Secrets never live in code.
import 'dotenv/config'

const nodeEnv = process.env.NODE_ENV ?? 'development'

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set. Copy server/.env.example to server/.env and fill it in.')
}
if (nodeEnv !== 'test' && process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 random characters (see server/.env.example).')
}

export const env = {
  nodeEnv,
  isProd: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  isDev: nodeEnv === 'development',
  port: Number(process.env.PORT ?? 5000),
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '1d',
  // no email service yet: return one-time tokens in responses so flows can be tried locally. Opt-in, never in production.
  exposeDevTokens: process.env.EXPOSE_DEV_TOKENS === 'true' && nodeEnv !== 'production',
  clientOrigins: (process.env.CLIENT_ORIGIN ?? 'http://localhost:5173').split(',').map((o) => o.trim()),
}
