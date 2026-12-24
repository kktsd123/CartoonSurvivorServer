import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import { AppError, ErrorCodes, ok } from '../errors.js';
import type { GameService } from '../services/gameService.js';
import type { WxCodeExchanger } from '../services/wxAuth.js';
import { signToken, verifyToken } from './auth.js';
import {
  AdRewardSchema,
  LeaderboardQuerySchema,
  RunFinishSchema,
  RunStartSchema,
  SaveSyncSchema,
  SkillActionSchema,
  TalentUpgradeSchema,
  WeaponActionSchema,
  WxLoginSchema,
  parseInput,
} from './schemas.js';

declare module 'fastify' {
  interface FastifyRequest {
    userId: number;
  }
}

export interface RouteDeps {
  config: AppConfig;
  service: GameService;
  wx: WxCodeExchanger;
}

/** 无需登录：/health、登录、远程配置 */
export async function publicRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { config, service, wx } = deps;

  app.get('/health', async () => ok({ status: 'ok', serverTime: service.nowSeconds() }));

  await app.register(
    async (pub) => {
      pub.post(
        '/auth/wx-login',
        { config: { rateLimit: { max: config.loginRateLimitMax, timeWindow: '1 minute' } } },
        async (request) => {
          const body = parseInput(WxLoginSchema, request.body);
          const session = await wx(body.code);
          const result = service.login(session.openid, body.nickname, body.avatarUrl);
          return ok({
            token: signToken(config, result.userId),
            expiresIn: config.jwtExpiresInSeconds,
            isNewUser: result.isNewUser,
            save: result.save,
          });
        },
      );

      pub.get('/config/remote', async () => ok(service.remoteConfig()));
    },
    { prefix: '/api/v1' },
  );
}

/** 需要 Authorization: Bearer <token> */
export async function protectedRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { config, service } = deps;

  await app.register(
    async (api) => {
      api.addHook('onRequest', async (request: FastifyRequest) => {
        const header = request.headers.authorization;
        if (!header || !header.startsWith('Bearer ')) {
          throw new AppError(ErrorCodes.UNAUTHORIZED, 'missing bearer token', 401);
        }
        let userId: number;
        try {
          userId = verifyToken(config, header.slice(7).trim());
        } catch {
          throw new AppError(ErrorCodes.UNAUTHORIZED, 'invalid or expired token', 401);
        }
        if (!service.userExists(userId)) {
          throw new AppError(ErrorCodes.UNAUTHORIZED, 'user not found', 401);
        }
        request.userId = userId;
      });

      api.get('/save', async (request) => ok({ save: service.getSave(request.userId) }));

      api.post('/save/sync', async (request) =>
        ok(service.syncSave(request.userId, parseInput(SaveSyncSchema, request.body))),
      );

      api.post('/talent/upgrade', async (request) => {
        const body = parseInput(TalentUpgradeSchema, request.body);
        return ok(service.upgradeTalent(request.userId, body.talentIndex));
      });

      api.post('/weapon/buy', async (request) => {
        const body = parseInput(WeaponActionSchema, request.body);
        return ok(service.buyWeapon(request.userId, body.weaponId));
      });

      api.post('/weapon/equip', async (request) => {
        const body = parseInput(WeaponActionSchema, request.body);
        return ok(service.equipWeapon(request.userId, body.weaponId));
      });

      api.post('/skill/buy', async (request) => {
        const body = parseInput(SkillActionSchema, request.body);
        return ok(service.buySkill(request.userId, body.skillId));
      });

      api.post('/skill/equip', async (request) => {
        const body = parseInput(SkillActionSchema, request.body);
        return ok(service.equipSkill(request.userId, body.skillId));
      });

      api.post('/skill/upgrade', async (request) => {
        const body = parseInput(SkillActionSchema, request.body);
        return ok(service.upgradeSkill(request.userId, body.skillId));
      });

      api.post('/run/start', async (request) => {
        const body = parseInput(RunStartSchema, request.body);
        return ok(service.startRun(request.userId, body.stageIndex));
      });

      api.post('/run/finish', async (request) =>
        ok(service.finishRun(request.userId, parseInput(RunFinishSchema, request.body))),
      );

      api.post('/ad/reward', async (request) => {
        const body = parseInput(AdRewardSchema, request.body);
        return ok(service.adReward(request.userId, body.placement, body.runId));
      });

      api.get('/leaderboard', async (request) => {
        const query = parseInput(LeaderboardQuerySchema, request.query);
        return ok(service.leaderboard(request.userId, query.limit ?? 50));
      });
    },
    { prefix: '/api/v1' },
  );
}
