import jwt from 'jsonwebtoken';
import type { AppConfig } from '../config.js';

const ISSUER = 'cartoon-survivor';

export const signToken = (config: AppConfig, userId: number) =>
  jwt.sign({}, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresInSeconds, subject: String(userId), issuer: ISSUER });

export function verifyToken(config: AppConfig, token: string): number {
  const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: ISSUER });
  const userId = typeof payload === 'string' || !payload.sub ? NaN : Number(payload.sub);
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid token subject');
  return userId;
}
