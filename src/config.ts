import { z } from 'zod';
import { AD_PLACEMENTS, type AdPlacement } from './domain/gameRules.js';

const DEV_JWT_SECRET = 'dev-only-insecure-jwt-secret-change-me-0000';
const text = (def: string) => z.string().optional().transform((v) => v?.trim() || def);
const boolFlag = (def: boolean) =>
  z.string().optional().transform((v) => (!v?.trim() ? def : ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase())));
const intValue = (def: number, min = 0) =>
  z.string().optional().transform((v, ctx) => {
    if (!v?.trim()) return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: `must be an integer >= ${min}` }); return z.NEVER; }
    return n;
  });

const EnvSchema = z.object({
  NODE_ENV: text('development'), HOST: text('0.0.0.0'), PORT: intValue(3000, 1), DB_PATH: text('./data/game.db'),
  JWT_SECRET: text(''), JWT_EXPIRES_IN_SECONDS: intValue(7 * 24 * 3600, 60),
  WX_APP_ID: text(''), WX_APP_SECRET: text(''), DEV_MOCK_LOGIN: boolFlag(false),
  ADS_ENABLED: boolFlag(true), MIN_CLIENT_VERSION: text('1.0.0'), NOTICE: text(''),
  CORS_ORIGINS: text(''), TRUST_PROXY: boolFlag(false), RATE_LIMIT_MAX: intValue(300, 1),
  LOGIN_RATE_LIMIT_MAX: intValue(20, 1), SYNC_MAX_GOLD_GAIN: intValue(3000, 0), LOG_LEVEL: text('info'),
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(env: Record<string, string | undefined>) {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid environment variables: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const e = parsed.data;
  const isProduction = e.NODE_ENV === 'production';
  const warnings: string[] = [];

  let jwtSecret = e.JWT_SECRET;
  if (!jwtSecret) {
    if (isProduction) throw new Error('JWT_SECRET is required in production');
    jwtSecret = DEV_JWT_SECRET;
    warnings.push('JWT_SECRET not set, using an insecure development secret');
  }
  if (isProduction && jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production');
  if (isProduction && e.DEV_MOCK_LOGIN) throw new Error('DEV_MOCK_LOGIN must not be enabled in production');
  if (!e.DEV_MOCK_LOGIN && (!e.WX_APP_ID || !e.WX_APP_SECRET)) {
    if (isProduction) throw new Error('WX_APP_ID and WX_APP_SECRET are required in production');
    warnings.push('WX_APP_ID / WX_APP_SECRET not set and DEV_MOCK_LOGIN=false: wx-login will fail');
  }
  if (e.DEV_MOCK_LOGIN) warnings.push('DEV_MOCK_LOGIN=true: any code is accepted, do not use in production');

  const adUnits = Object.fromEntries(AD_PLACEMENTS.map((p) => [p, env[`AD_UNIT_${p.toUpperCase()}`]?.trim() ?? ''])) as Record<AdPlacement, string>;
  return {
    nodeEnv: e.NODE_ENV, isProduction, host: e.HOST, port: e.PORT, dbPath: e.DB_PATH,
    jwtSecret, jwtExpiresInSeconds: e.JWT_EXPIRES_IN_SECONDS, wxAppId: e.WX_APP_ID, wxAppSecret: e.WX_APP_SECRET,
    devMockLogin: e.DEV_MOCK_LOGIN, adsEnabled: e.ADS_ENABLED, minClientVersion: e.MIN_CLIENT_VERSION, notice: e.NOTICE,
    adUnits, corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: e.TRUST_PROXY, rateLimitMax: e.RATE_LIMIT_MAX, loginRateLimitMax: e.LOGIN_RATE_LIMIT_MAX,
    syncMaxGoldGain: e.SYNC_MAX_GOLD_GAIN, logLevel: e.LOG_LEVEL, logger: e.NODE_ENV !== 'test', warnings,
  };
}
