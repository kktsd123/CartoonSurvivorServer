import { z } from 'zod';
import type { AdPlacement } from './domain/gameRules.js';

const DEV_JWT_SECRET = 'dev-only-insecure-jwt-secret-change-me-0000';

const boolFlag = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v.trim() === '') return def;
      return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
    });

const intValue = (def: number, min = 0) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return def;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `must be an integer >= ${min}` });
        return z.NEVER;
      }
      return n;
    });

const text = (def: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? def : v.trim()));

const EnvSchema = z.object({
  NODE_ENV: text('development'),
  HOST: text('0.0.0.0'),
  PORT: intValue(3000, 1),
  DB_PATH: text('./data/game.db'),
  JWT_SECRET: text(''),
  JWT_EXPIRES_IN_SECONDS: intValue(7 * 24 * 3600, 60),
  WX_APP_ID: text(''),
  WX_APP_SECRET: text(''),
  DEV_MOCK_LOGIN: boolFlag(false),
  ADS_ENABLED: boolFlag(true),
  MIN_CLIENT_VERSION: text('1.0.0'),
  NOTICE: text(''),
  AD_UNIT_LEVELUP_REFRESH: text(''),
  AD_UNIT_LEVELUP_TAKE_ALL: text(''),
  AD_UNIT_AD_REVIVE: text(''),
  AD_UNIT_AD_DOUBLE_GOLD: text(''),
  AD_UNIT_TALENT_RESET: text(''),
  AD_UNIT_WEAPON_TRIAL: text(''),
  CORS_ORIGINS: text(''),
  TRUST_PROXY: boolFlag(false),
  RATE_LIMIT_MAX: intValue(300, 1),
  LOGIN_RATE_LIMIT_MAX: intValue(20, 1),
  SYNC_MAX_GOLD_GAIN: intValue(3000, 0),
  LOG_LEVEL: text('info'),
});

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  host: string;
  port: number;
  dbPath: string;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  wxAppId: string;
  wxAppSecret: string;
  devMockLogin: boolean;
  adsEnabled: boolean;
  minClientVersion: string;
  notice: string;
  adUnits: Record<AdPlacement, string>;
  corsOrigins: string[];
  trustProxy: boolean;
  rateLimitMax: number;
  loginRateLimitMax: number;
  syncMaxGoldGain: number;
  logLevel: string;
  logger: boolean;
  /** 启动时需要打印的提示（不含任何密钥） */
  warnings: string[];
}

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const names = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment variables: ${names}`);
  }
  const e = parsed.data;
  const isProduction = e.NODE_ENV === 'production';
  const warnings: string[] = [];

  let jwtSecret = e.JWT_SECRET;
  if (!jwtSecret) {
    if (isProduction) throw new Error('JWT_SECRET is required in production');
    jwtSecret = DEV_JWT_SECRET;
    warnings.push('JWT_SECRET not set, using an insecure development secret');
  }
  if (isProduction && jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
  if (isProduction && e.DEV_MOCK_LOGIN) {
    throw new Error('DEV_MOCK_LOGIN must not be enabled in production');
  }
  if (!e.DEV_MOCK_LOGIN && (!e.WX_APP_ID || !e.WX_APP_SECRET)) {
    if (isProduction) throw new Error('WX_APP_ID and WX_APP_SECRET are required in production');
    warnings.push('WX_APP_ID / WX_APP_SECRET not set and DEV_MOCK_LOGIN=false: wx-login will fail');
  }
  if (e.DEV_MOCK_LOGIN) warnings.push('DEV_MOCK_LOGIN=true: any code is accepted, do not use in production');

  return {
    nodeEnv: e.NODE_ENV,
    isProduction,
    host: e.HOST,
    port: e.PORT,
    dbPath: e.DB_PATH,
    jwtSecret,
    jwtExpiresInSeconds: e.JWT_EXPIRES_IN_SECONDS,
    wxAppId: e.WX_APP_ID,
    wxAppSecret: e.WX_APP_SECRET,
    devMockLogin: e.DEV_MOCK_LOGIN,
    adsEnabled: e.ADS_ENABLED,
    minClientVersion: e.MIN_CLIENT_VERSION,
    notice: e.NOTICE,
    adUnits: {
      levelup_refresh: e.AD_UNIT_LEVELUP_REFRESH,
      levelup_take_all: e.AD_UNIT_LEVELUP_TAKE_ALL,
      ad_revive: e.AD_UNIT_AD_REVIVE,
      ad_double_gold: e.AD_UNIT_AD_DOUBLE_GOLD,
      talent_reset: e.AD_UNIT_TALENT_RESET,
      weapon_trial: e.AD_UNIT_WEAPON_TRIAL,
    },
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
    trustProxy: e.TRUST_PROXY,
    rateLimitMax: e.RATE_LIMIT_MAX,
    loginRateLimitMax: e.LOGIN_RATE_LIMIT_MAX,
    syncMaxGoldGain: e.SYNC_MAX_GOLD_GAIN,
    logLevel: e.LOG_LEVEL,
    logger: e.NODE_ENV !== 'test',
    warnings,
  };
}
