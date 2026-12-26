import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../config.js';
import { AppError, ErrorCodes } from '../errors.js';

export interface WxSession { openid: string; unionid?: string; }
export type WxCodeExchanger = (code: string) => Promise<WxSession>;

export const mockOpenid = (code: string) => `mock_${createHash('sha256').update(code).digest('hex').slice(0, 24)}`;

export function createWxCodeExchanger(config: AppConfig, log: FastifyBaseLogger): WxCodeExchanger {
  if (config.devMockLogin) return async (code) => ({ openid: mockOpenid(code) });

  return async (code) => {
    if (!config.wxAppId || !config.wxAppSecret) throw new AppError(ErrorCodes.WX_LOGIN_FAILED, 'wechat login is not configured', 503);
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    for (const [k, v] of [['appid', config.wxAppId], ['secret', config.wxAppSecret], ['js_code', code], ['grant_type', 'authorization_code']]) {
      url.searchParams.set(k, v);
    }
    let body: { openid?: string; unionid?: string; errcode?: number };
    try {
      body = (await (await fetch(url, { signal: AbortSignal.timeout(5000) })).json()) as typeof body;
    } catch {
      log.warn('jscode2session request failed');
      throw new AppError(ErrorCodes.WX_LOGIN_FAILED, 'wechat service unavailable', 502);
    }
    if (body.errcode || !body.openid) {
      log.warn({ errcode: body.errcode }, 'jscode2session rejected code');
      throw new AppError(ErrorCodes.WX_LOGIN_FAILED, 'wechat login failed', 401);
    }
    return { openid: body.openid, unionid: body.unionid };
  };
}
