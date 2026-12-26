import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { AppConfig } from '../config.js';
import { AppError, ErrorCodes, ok } from '../errors.js';
import type { GameService } from '../services/gameService.js';
import type { WxCodeExchanger } from '../services/wxAuth.js';
import { signToken, verifyToken } from './auth.js';
import {
  AdRewardSchema, LeaderboardQuerySchema, RunFinishSchema, RunStartSchema,
  SaveSyncSchema, SkillActionSchema, TalentUpgradeSchema, WeaponActionSchema, WxLoginSchema, parseInput,
} from './schemas.js';

declare module 'fastify' { interface FastifyRequest { userId: number; } }

export interface RouteDeps { config: AppConfig; service: GameService; wx: WxCodeExchanger; }

export async function publicRoutes(app: FastifyInstance, { config, service, wx }: RouteDeps): Promise<void> {
  app.get('/health', async () => ok({ status: 'ok', serverTime: service.nowSeconds() }));
  await app.register(async (pub) => {
    pub.post('/auth/wx-login', { config: { rateLimit: { max: config.loginRateLimitMax, timeWindow: '1 minute' } } }, async (req) => {
      const body = parseInput(WxLoginSchema, req.body);
      const { openid } = await wx(body.code);
      const res = service.login(openid, body.nickname, body.avatarUrl);
      return ok({ token: signToken(config, res.userId), expiresIn: config.jwtExpiresInSeconds, isNewUser: res.isNewUser, save: res.save });
    });
    pub.get('/config/remote', async () => ok(service.remoteConfig()));
  }, { prefix: '/api/v1' });
}

export async function protectedRoutes(app: FastifyInstance, { config, service }: RouteDeps): Promise<void> {
  await app.register(async (api) => {
    api.addHook('onRequest', async (req: FastifyRequest) => {
      const header = req.headers.authorization;
      if (!header?.startsWith('Bearer ')) throw new AppError(ErrorCodes.UNAUTHORIZED, 'missing bearer token', 401);
      let userId: number;
      try { userId = verifyToken(config, header.slice(7).trim()); }
      catch { throw new AppError(ErrorCodes.UNAUTHORIZED, 'invalid or expired token', 401); }
      if (!service.userExists(userId)) throw new AppError(ErrorCodes.UNAUTHORIZED, 'user not found', 401);
      req.userId = userId;
    });

    const post = <T extends z.ZodTypeAny>(path: string, schema: T, fn: (uid: number, body: z.output<T>) => unknown) =>
      api.post(path, async (req) => ok(fn(req.userId, parseInput(schema, req.body))));

    api.get('/save', async (req) => ok({ save: service.getSave(req.userId) }));
    api.get('/leaderboard', async (req) => ok(service.leaderboard(req.userId, parseInput(LeaderboardQuerySchema, req.query).limit ?? 50)));
    post('/save/sync', SaveSyncSchema, (uid, b) => service.syncSave(uid, b));
    post('/talent/upgrade', TalentUpgradeSchema, (uid, b) => service.upgradeTalent(uid, b.talentIndex));
    post('/weapon/buy', WeaponActionSchema, (uid, b) => service.buyWeapon(uid, b.weaponId));
    post('/weapon/equip', WeaponActionSchema, (uid, b) => service.equipWeapon(uid, b.weaponId));
    post('/skill/buy', SkillActionSchema, (uid, b) => service.buySkill(uid, b.skillId));
    post('/skill/equip', SkillActionSchema, (uid, b) => service.equipSkill(uid, b.skillId));
    post('/skill/upgrade', SkillActionSchema, (uid, b) => service.upgradeSkill(uid, b.skillId));
    post('/run/start', RunStartSchema, (uid, b) => service.startRun(uid, b.stageIndex));
    post('/run/finish', RunFinishSchema, (uid, b) => service.finishRun(uid, b));
    post('/ad/reward', AdRewardSchema, (uid, b) => service.adReward(uid, b.placement, b.runId));
  }, { prefix: '/api/v1' });
}
