import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';
import { AppError, ErrorCodes } from './errors.js';
import { protectedRoutes, publicRoutes } from './http/routes.js';
import { SqliteRepository } from './repositories/sqliteRepository.js';
import type { GameRepository } from './repositories/types.js';
import { GameService, type Clock } from './services/gameService.js';
import { createWxCodeExchanger, type WxCodeExchanger } from './services/wxAuth.js';

export interface BuildAppOptions {
  config: AppConfig;
  repo?: GameRepository;
  clock?: Clock;
  wxCodeExchanger?: WxCodeExchanger;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config } = options;

  const app = Fastify({
    logger: config.logger
      ? {
          level: config.logLevel,
          redact: { paths: ['req.headers.authorization', 'req.headers.cookie'], censor: '[REDACTED]' },
        }
      : false,
    trustProxy: config.trustProxy,
    bodyLimit: 16 * 1024,
  });

  for (const w of config.warnings) app.log.warn(w);

  const repo = options.repo ?? new SqliteRepository(config.dbPath);
  const clock = options.clock ?? Date.now;
  const service = new GameService(repo, config, clock);
  const wx = options.wxCodeExchanger ?? createWxCodeExchanger(config, app.log);

  app.decorateRequest('userId', 0);
  app.addHook('onClose', async () => repo.close());

  // 微信小游戏 wx.request 不受 CORS 限制；CORS 只影响浏览器调试 / 管理后台
  const origins = config.corsOrigins;
  await app.register(cors, {
    origin: origins.length === 0 ? false : origins.includes('*') ? true : origins,
    methods: ['GET', 'POST'],
  });

  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    errorResponseBuilder: () => new AppError(ErrorCodes.RATE_LIMITED, 'too many requests', 429),
  });

  app.setErrorHandler((error: Error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({ code: error.code, message: error.message, data: error.data });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 429) {
      return reply.status(429).send({ code: ErrorCodes.RATE_LIMITED, message: 'too many requests', data: null });
    }
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ code: ErrorCodes.VALIDATION_ERROR, message: 'bad request', data: null });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.status(500).send({ code: ErrorCodes.INTERNAL_ERROR, message: 'internal error', data: null });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send({ code: ErrorCodes.NOT_FOUND, message: 'not found', data: null });
  });

  const deps = { config, service, wx };
  await publicRoutes(app, deps);
  await protectedRoutes(app, deps);

  return app;
}
