import jwt from 'jsonwebtoken';
import type { AppConfig } from '../config.js';

const ISSUER = 'cartoon-survivor';

export function signToken(config: AppConfig, userId: number): string {
  return jwt.sign({}, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresInSeconds,
    subject: String(userId),
    issuer: ISSUER,
  });
}

/** 校验成功返回 userId，失败抛错 */
export function verifyToken(config: AppConfig, token: string): number {
  const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: ISSUER });
  if (typeof payload === 'string' || !payload.sub) throw new Error('invalid token payload');
  const userId = Number(payload.sub);
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid token subject');
  return userId;
}
