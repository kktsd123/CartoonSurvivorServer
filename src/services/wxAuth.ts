import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../config.js';
import { AppError, ErrorCodes } from '../errors.js';

export interface WxSession {
  openid: string;
  unionid?: string;
}

export type WxCodeExchanger = (code: string) => Promise<WxSession>;

interface Code2SessionResponse {
  openid?: string;
  unionid?: string;
  session_key?: string;
  errcode?: number;
  errmsg?: string;
}

/** 本地联调：相同 code 永远映射到同一个测试 openid */
export function mockOpenid(code: string): string {
  return `mock_${createHash('sha256').update(code).digest('hex').slice(0, 24)}`;
}

export function createWxCodeExchanger(config: AppConfig, log: FastifyBaseLogger): WxCodeExchanger {
  if (config.devMockLogin) {
    return async (code) => ({ openid: mockOpenid(code) });
  }

  return async (code) => {
    if (!config.wxAppId || !config.wxAppSecret) {
      throw new AppError(ErrorCodes.WX_LOGIN_FAILED, 'wechat login is not configured', 503);
    }
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.searchParams.set('appid', config.wxAppId);
    url.searchParams.set('secret', config.wxAppSecret);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');

    let body: Code2SessionResponse;
    try {
      // 注意：url 含 AppSecret，任何情况下都不要打印 url
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      body = (await res.json()) as Code2SessionResponse;
    } catch {
      log.warn('jscode2session request failed');
      throw new AppError(ErrorCodes.WX_LOGIN_FAILED, 'wechat service unavailable', 502);
    }
    if (body.errcode || !body.openid) {
      log.warn({ errcode: body.errcode }, 'jscode2session rejected code');
      throw new AppError(ErrorCodes.WX_LOGIN_FAILED, 'wechat login failed', 401);
    }
    // session_key 本服务用不到，不落库也不返回
    return { openid: body.openid, unionid: body.unionid };
  };
}
