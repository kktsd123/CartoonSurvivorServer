export const ErrorCodes = {
  OK: 0,
  VALIDATION_ERROR: 1001,
  UNAUTHORIZED: 1002,
  RATE_LIMITED: 1003,
  NOT_FOUND: 1004,
  WX_LOGIN_FAILED: 2001,
  SAVE_VERSION_CONFLICT: 3001,
  SAVE_INVALID: 3002,
  TALENT_MAX_LEVEL: 4001,
  GOLD_NOT_ENOUGH: 4002,
  WEAPON_ALREADY_OWNED: 4003,
  WEAPON_NOT_OWNED: 4004,
  SKILL_ALREADY_OWNED: 4005,
  SKILL_NOT_OWNED: 4006,
  SKILL_MAX_LEVEL: 4007,
  STAGE_LOCKED: 5001,
  RUN_NOT_FOUND: 5002,
  RUN_ALREADY_FINISHED: 5003,
  RUN_STAGE_MISMATCH: 5004,
  RUN_TIME_INVALID: 5005,
  RUN_EXPIRED: 5006,
  AD_PLACEMENT_INVALID: 6001,
  AD_RUN_REQUIRED: 6002,
  AD_ALREADY_CLAIMED: 6003,
  AD_RUN_NOT_FINISHED: 6004,
  AD_RUN_ALREADY_FINISHED: 6005,
  INTERNAL_ERROR: 9999,
} as const;

export class AppError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly statusCode = 400,
    public readonly data: unknown = null,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
}

export function ok<T>(data: T): ApiEnvelope<T> {
  return { code: ErrorCodes.OK, message: 'ok', data };
}
