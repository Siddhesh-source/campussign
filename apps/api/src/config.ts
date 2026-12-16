import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
dotenv.config({ path: path.join(ROOT, '.env') });

export const config = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-me',
  dbPath: path.resolve(ROOT, process.env.DB_PATH || 'apps/api/data/app.sqlite'),
  storageDir: path.resolve(ROOT, process.env.STORAGE_DIR || 'apps/api/storage'),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:5173',
  webDist: path.join(ROOT, 'apps', 'web', 'dist'),
  trustProxy: process.env.TRUST_PROXY === '1',
  collegeId: (process.env.COLLEGE_ID || 'COLLEGE-001').slice(0, 31),
  /** Demo/testing: treat every step's SLA as this many minutes instead of its hours. */
  slaMinutes: process.env.SLA_MINUTES ? Number(process.env.SLA_MINUTES) : null,
  email: {
    provider: (process.env.EMAIL_PROVIDER || 'log') as 'log' | 'ses' | 'off',
    from: process.env.EMAIL_FROM || 'CampusSign <no-reply@campus.example>',
    sesRegion: process.env.SES_REGION || process.env.AWS_REGION || 'ap-south-1',
    redirectAll: process.env.EMAIL_REDIRECT_ALL || '',
  },
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 5),
  /** Demo-profile id + PIN log in. Off in production unless ALLOW_PIN_LOGIN=1. */
  allowPinLogin: process.env.ALLOW_PIN_LOGIN ? process.env.ALLOW_PIN_LOGIN === '1' : process.env.NODE_ENV !== 'production',
  chainMode: (process.env.CHAIN_MODE || 'local') as 'local' | 'amoy' | 'off',
  localRpcUrl: process.env.CHAIN_RPC_URL || 'http://127.0.0.1:8545',
  amoyRpcUrl: process.env.AMOY_RPC_URL || 'https://rpc-amoy.polygon.technology',
  amoyPrivateKey: process.env.AMOY_PRIVATE_KEY || '',
  groq: {
    apiKey: process.env.GROQ_API_KEY || '',
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    enabled: process.env.GROQ_ENABLED !== '0',
    baseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    maxInputChars: Number(process.env.GROQ_MAX_INPUT_CHARS || 4000),
    maxOutputTokens: Number(process.env.GROQ_MAX_OUTPUT_TOKENS || 300),
    dailyRequestLimit: Number(process.env.GROQ_DAILY_REQUEST_LIMIT || 1000),
    maxRetries: Math.min(Number(process.env.GROQ_MAX_RETRIES || 2), 3),
  },
};
