import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { ErrorCodes } from '../src/errors.js';

let nowMs = Date.UTC(2025, 0, 1, 12, 0, 0);
const clock = () => nowMs;
const advance = (seconds: number) => {
  nowMs += seconds * 1000;
};

function testConfig(overrides: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    DB_PATH: ':memory:',
    DEV_MOCK_LOGIN: 'true',
    JWT_SECRET: 'vitest-only-secret-0123456789abcdef',
    RATE_LIMIT_MAX: '10000',
    LOGIN_RATE_LIMIT_MAX: '10000',
    AD_UNIT_LEVELUP_REFRESH: 'adunit-refresh',
    AD_UNIT_LEVELUP_TAKE_ALL: 'adunit-take-all',
    AD_UNIT_AD_REVIVE: 'adunit-revive',
    AD_UNIT_AD_DOUBLE_GOLD: 'adunit-double',
    AD_UNIT_TALENT_RESET: 'adunit-talent-reset',
    AD_UNIT_WEAPON_TRIAL: 'adunit-weapon-trial',
    NOTICE: '欢迎来到都市割草大作战',
    ...overrides,
  });
}

describe('CartoonSurvivor server end-to-end flow', () => {
  let app: FastifyInstance;
  const api = () => request(app.server);
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  let tokenA = '';
  let tokenB = '';
  let tokenC = '';
  let run1 = '';
  let run2 = '';
  let goldA = 0;

  async function login(code: string, nickname?: string) {
    const res = await api().post('/api/v1/auth/wx-login').send({ code, nickname, avatarUrl: '' });
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(0);
    return res.body.data;
  }

  beforeAll(async () => {
    app = await buildApp({ config: testConfig(), clock });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('health check works without auth', async () => {
    const res = await api().get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ code: 0, message: 'ok', data: { status: 'ok' } });
  });

  it('rejects protected endpoints without or with a bad token', async () => {
    const noToken = await api().get('/api/v1/save');
    expect(noToken.status).toBe(401);
    expect(noToken.body.code).toBe(ErrorCodes.UNAUTHORIZED);

    const badToken = await api().get('/api/v1/save').set(bearer('not-a-jwt'));
    expect(badToken.status).toBe(401);
    expect(badToken.body.code).toBe(ErrorCodes.UNAUTHORIZED);
  });

  it('mock wx-login issues a JWT and maps the same code to the same user', async () => {
    const first = await login('player-a', '张三丰');
    expect(typeof first.token).toBe('string');
    expect(first.isNewUser).toBe(true);
    expect(first.save).toEqual({
      unlockedStage: 1,
      gold: 0,
      talentLevels: [0, 0, 0, 0, 0, 0, 0, 0],
      ownedWeapons: [0],
      equippedWeapon: 0,
      ownedSkills: [0],
      equippedSkill: 0,
      skillLevels: [1, 0, 0, 0],
      firstRunTrialDone: false,
      version: 1,
    });
    expect(JSON.stringify(first)).not.toContain('openid');

    const again = await login('player-a');
    expect(again.isNewUser).toBe(false);
    tokenA = again.token;

    const bad = await api().post('/api/v1/auth/wx-login').send({ code: '' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('returns the default save for a new user', async () => {
    const res = await api().get('/api/v1/save').set(bearer(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.data.save).toEqual({
      unlockedStage: 1,
      gold: 0,
      talentLevels: [0, 0, 0, 0, 0, 0, 0, 0],
      ownedWeapons: [0],
      equippedWeapon: 0,
      ownedSkills: [0],
      equippedSkill: 0,
      skillLevels: [1, 0, 0, 0],
      firstRunTrialDone: false,
      version: 1,
    });
  });

  it('refuses to start a locked stage and starts stage 1', async () => {
    const locked = await api().post('/api/v1/run/start').set(bearer(tokenA)).send({ stageIndex: 2 });
    expect(locked.status).toBe(403);
    expect(locked.body.code).toBe(ErrorCodes.STAGE_LOCKED);

    const res = await api().post('/api/v1/run/start').set(bearer(tokenA)).send({ stageIndex: 1 });
    expect(res.status).toBe(200);
    expect(res.body.data.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.data.serverTime).toBe(Math.floor(nowMs / 1000));
    run1 = res.body.data.runId;
  });

  it('rejects impossible run timings', async () => {
    advance(10);
    const tooFast = await api()
      .post('/api/v1/run/finish')
      .set(bearer(tokenA))
      .send({ runId: run1, stageIndex: 1, victory: true, elapsedSeconds: 10, kills: 50, collectedGold: 10, usedRevive: false });
    expect(tooFast.status).toBe(400);
    expect(tooFast.body.code).toBe(ErrorCodes.RUN_TIME_INVALID);

    const longerThanServer = await api()
      .post('/api/v1/run/finish')
      .set(bearer(tokenA))
      .send({ runId: run1, stageIndex: 1, victory: true, elapsedSeconds: 150, kills: 50, collectedGold: 10, usedRevive: false });
    expect(longerThanServer.status).toBe(400);
    expect(longerThanServer.body.code).toBe(ErrorCodes.RUN_TIME_INVALID);
  });

  it('settles a victory, grants clear reward and unlocks stage 2', async () => {
    advance(150);
    const res = await api()
      .post('/api/v1/run/finish')
      .set(bearer(tokenA))
      .send({ runId: run1, stageIndex: 1, victory: true, elapsedSeconds: 150.4, kills: 320, collectedGold: 80, usedRevive: false, clearedWaves: 5 });
    expect(res.status).toBe(200);
    expect(res.body.data.reward).toMatchObject({
      runId: run1,
      stageIndex: 1,
      victory: true,
      elapsedSeconds: 150,
      kills: 320,
      collectedGold: 80,
      clearGold: 110,
      totalGold: 190,
      goldCapped: false,
      newlyUnlockedStage: 2,
      doubleGoldAvailable: true,
    });
    expect(res.body.data.save).toEqual({
      unlockedStage: 2,
      gold: 190,
      talentLevels: [0, 0, 0, 0, 0, 0, 0, 0],
      ownedWeapons: [0],
      equippedWeapon: 0,
      ownedSkills: [0],
      equippedSkill: 0,
      skillLevels: [1, 0, 0, 0],
      firstRunTrialDone: true,
      version: 2,
    });
  });

  it('rejects settling the same runId twice (idempotent / anti-replay)', async () => {
    const res = await api()
      .post('/api/v1/run/finish')
      .set(bearer(tokenA))
      .send({ runId: run1, stageIndex: 1, victory: true, elapsedSeconds: 150, kills: 320, collectedGold: 80, usedRevive: false });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(ErrorCodes.RUN_ALREADY_FINISHED);

    const save = await api().get('/api/v1/save').set(bearer(tokenA));
    expect(save.body.data.save.gold).toBe(190);
  });

  it('ad_double_gold grants once and rejects a second claim', async () => {
    const first = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_double_gold', runId: run1 });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ placement: 'ad_double_gold', granted: true, bonusGold: 190 });
    expect(first.body.data.save).toMatchObject({ gold: 380, version: 3 });

    const second = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_double_gold', runId: run1 });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe(ErrorCodes.AD_ALREADY_CLAIMED);

    const save = await api().get('/api/v1/save').set(bearer(tokenA));
    expect(save.body.data.save.gold).toBe(380);
  });

  it('validates ad placements and run binding', async () => {
    const invalid = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'free_money' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe(ErrorCodes.AD_PLACEMENT_INVALID);

    const noRun = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_double_gold', runId: '' });
    expect(noRun.status).toBe(400);
    expect(noRun.body.code).toBe(ErrorCodes.AD_RUN_REQUIRED);

    const refresh = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'levelup_refresh' });
    expect(refresh.status).toBe(200);
    expect(refresh.body.data).toMatchObject({ placement: 'levelup_refresh', granted: true, bonusGold: 0 });

    const takeAll = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'levelup_take_all' });
    expect(takeAll.status).toBe(200);

    const weaponTrial = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'weapon_trial' });
    expect(weaponTrial.status).toBe(200);
    expect(weaponTrial.body.data).toMatchObject({ placement: 'weapon_trial', granted: true, bonusGold: 0 });
  });

  it('ad_revive works once per run; double gold needs a finished run; gold is capped', async () => {
    const start = await api().post('/api/v1/run/start').set(bearer(tokenA)).send({ stageIndex: 2 });
    expect(start.status).toBe(200);
    run2 = start.body.data.runId;

    const early = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_double_gold', runId: run2 });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe(ErrorCodes.AD_RUN_NOT_FINISHED);

    const revive = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_revive', runId: run2 });
    expect(revive.status).toBe(200);
    expect(revive.body.data.granted).toBe(true);

    const reviveAgain = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_revive', runId: run2 });
    expect(reviveAgain.status).toBe(409);
    expect(reviveAgain.body.code).toBe(ErrorCodes.AD_ALREADY_CLAIMED);

    advance(60);
    const finish = await api()
      .post('/api/v1/run/finish')
      .set(bearer(tokenA))
      .send({ runId: run2, stageIndex: 2, victory: false, elapsedSeconds: 60, kills: 100, collectedGold: 999999, usedRevive: true });
    expect(finish.status).toBe(200);
    const reward = finish.body.data.reward;
    expect(reward.victory).toBe(false);
    expect(reward.clearGold).toBe(0);
    expect(reward.goldCapped).toBe(true);
    // Stage 2 cap: ceil(60 * 2.3 * 1.0) + 20 = 158
    expect(reward.collectedGold).toBe(158);
    expect(reward.newlyUnlockedStage).toBe(0);
    expect(finish.body.data.save.unlockedStage).toBe(2);
    expect(finish.body.data.save.gold).toBe(380 + 158);

    // Double gold on run2 (+158 => 696) so player A can test all 8 talent upgrades
    const dbl2 = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_double_gold', runId: run2 });
    expect(dbl2.status).toBe(200);
    expect(dbl2.body.data.bonusGold).toBe(158);
    goldA = dbl2.body.data.save.gold;
    expect(goldA).toBe(696);

    const reviveAfterFinish = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'ad_revive', runId: run2 });
    expect(reviveAfterFinish.status).toBe(409);
    expect(reviveAfterFinish.body.code).toBe(ErrorCodes.AD_RUN_ALREADY_FINISHED);
  });

  it('upgrades all 8 talents with the client cost formula and resets via talent_reset ad', async () => {
    const up1 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 0 });
    expect(up1.status).toBe(200);
    expect(up1.body.data).toMatchObject({ talentIndex: 0, newLevel: 1, cost: 50, nextCost: 95 });
    expect(up1.body.data.save.gold).toBe(goldA - 50);

    const up2 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 0 });
    expect(up2.body.data).toMatchObject({ newLevel: 2, cost: 95 });

    const up3 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 3 });
    expect(up3.body.data).toMatchObject({ newLevel: 1, cost: 70, nextCost: 130 });

    // New talents 4..7
    const up4 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 4 });
    expect(up4.status).toBe(200);
    expect(up4.body.data).toMatchObject({ talentIndex: 4, newLevel: 1, cost: 80, nextCost: 150 });

    const up5 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 5 });
    expect(up5.status).toBe(200);
    expect(up5.body.data).toMatchObject({ talentIndex: 5, newLevel: 1, cost: 80, nextCost: 150 });

    const up6 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 6 });
    expect(up6.status).toBe(200);
    expect(up6.body.data).toMatchObject({ talentIndex: 6, newLevel: 1, cost: 90, nextCost: 170 });

    const up7 = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 7 });
    expect(up7.status).toBe(200);
    expect(up7.body.data).toMatchObject({ talentIndex: 7, newLevel: 1, cost: 100, nextCost: 190 });

    const totalSpent = 50 + 95 + 70 + 80 + 80 + 90 + 100;
    expect(up7.body.data.save).toMatchObject({
      gold: goldA - totalSpent,
      talentLevels: [2, 0, 0, 1, 1, 1, 1, 1],
      version: 12,
    });

    const badIndex = await api().post('/api/v1/talent/upgrade').set(bearer(tokenA)).send({ talentIndex: 8 });
    expect(badIndex.status).toBe(400);
    expect(badIndex.body.code).toBe(ErrorCodes.VALIDATION_ERROR);

    // talent_reset ad refunds 100% of spent gold across all 8 talents
    const reset = await api().post('/api/v1/ad/reward').set(bearer(tokenA)).send({ placement: 'talent_reset' });
    expect(reset.status).toBe(200);
    expect(reset.body.data).toMatchObject({
      placement: 'talent_reset',
      granted: true,
      bonusGold: totalSpent,
    });
    expect(reset.body.data.save).toMatchObject({
      gold: goldA,
      talentLevels: [0, 0, 0, 0, 0, 0, 0, 0],
      version: 13,
    });
  });

  it('supports rebalanced 4-weapon and 4-tactical-skill buy/equip flows with validation', async () => {
    // Buy already-owned starter weapon 0 -> 4003
    const buyStarter = await api().post('/api/v1/weapon/buy').set(bearer(tokenA)).send({ weaponId: 0 });
    expect(buyStarter.status).toBe(409);
    expect(buyStarter.body.code).toBe(ErrorCodes.WEAPON_ALREADY_OWNED);
    expect(buyStarter.body.data.save.ownedWeapons).toEqual([0]);

    // Buy weapon 1 (rebalanced price 1800) with insufficient gold (600) -> 4002
    const weaponTooExpensive = await api().post('/api/v1/weapon/buy').set(bearer(tokenA)).send({ weaponId: 1 });
    expect(weaponTooExpensive.status).toBe(409);
    expect(weaponTooExpensive.body.code).toBe(ErrorCodes.GOLD_NOT_ENOUGH);

    // Buy skill 1 (price 1200) with insufficient gold (600) -> 4002
    const skillTooExpensive = await api().post('/api/v1/skill/buy').set(bearer(tokenA)).send({ skillId: 1 });
    expect(skillTooExpensive.status).toBe(409);
    expect(skillTooExpensive.body.code).toBe(ErrorCodes.GOLD_NOT_ENOUGH);

    // Top up +2500 via valid offline sync (<= 3000 cap) -> gold = 3100, version = 14
    const topup = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenA))
      .send({ unlockedStage: 2, gold: 3100, talentLevels: [0, 0, 0, 0, 0, 0, 0, 0], version: 13 });
    expect(topup.status).toBe(200);
    goldA = topup.body.data.save.gold;
    expect(goldA).toBe(3100);

    // Buy weapon 3 (rebalanced price 12000) still fails with 4002
    const barrettTooExpensive = await api().post('/api/v1/weapon/buy').set(bearer(tokenA)).send({ weaponId: 3 });
    expect(barrettTooExpensive.status).toBe(409);
    expect(barrettTooExpensive.body.code).toBe(ErrorCodes.GOLD_NOT_ENOUGH);

    // Equip unowned weapon 1 -> 4004
    const equipUnowned = await api().post('/api/v1/weapon/equip').set(bearer(tokenA)).send({ weaponId: 1 });
    expect(equipUnowned.status).toBe(409);
    expect(equipUnowned.body.code).toBe(ErrorCodes.WEAPON_NOT_OWNED);

    // Buy weapon 1 (price 1800) -> succeeds & auto-equips
    const buy1 = await api().post('/api/v1/weapon/buy').set(bearer(tokenA)).send({ weaponId: 1 });
    expect(buy1.status).toBe(200);
    expect(buy1.body.data).toMatchObject({ weaponId: 1, cost: 1800 });
    expect(buy1.body.data.save).toMatchObject({
      gold: 1300,
      ownedWeapons: [0, 1],
      equippedWeapon: 1,
      version: 15,
    });

    // Re-buy weapon 1 -> 4003
    const rebuy1 = await api().post('/api/v1/weapon/buy').set(bearer(tokenA)).send({ weaponId: 1 });
    expect(rebuy1.status).toBe(409);
    expect(rebuy1.body.code).toBe(ErrorCodes.WEAPON_ALREADY_OWNED);

    // Equip weapon 0 -> succeeds
    const equip0 = await api().post('/api/v1/weapon/equip').set(bearer(tokenA)).send({ weaponId: 0 });
    expect(equip0.status).toBe(200);
    expect(equip0.body.data).toMatchObject({ weaponId: 0 });
    expect(equip0.body.data.save).toMatchObject({
      ownedWeapons: [0, 1],
      equippedWeapon: 0,
      version: 16,
    });

    // Out of range weaponId -> 1001
    const badWeapon = await api().post('/api/v1/weapon/buy').set(bearer(tokenA)).send({ weaponId: 4 });
    expect(badWeapon.status).toBe(400);
    expect(badWeapon.body.code).toBe(ErrorCodes.VALIDATION_ERROR);

    // --- Tactical active skills ---
    // Buy starter skill 0 -> 4005
    const buyStarterSkill = await api().post('/api/v1/skill/buy').set(bearer(tokenA)).send({ skillId: 0 });
    expect(buyStarterSkill.status).toBe(409);
    expect(buyStarterSkill.body.code).toBe(ErrorCodes.SKILL_ALREADY_OWNED);
    expect(buyStarterSkill.body.data.save.ownedSkills).toEqual([0]);

    // Equip unowned skill 1 -> 4006
    const equipUnownedSkill = await api().post('/api/v1/skill/equip').set(bearer(tokenA)).send({ skillId: 1 });
    expect(equipUnownedSkill.status).toBe(409);
    expect(equipUnownedSkill.body.code).toBe(ErrorCodes.SKILL_NOT_OWNED);

    // Buy skill 2 (price 2400) with 1300 gold -> 4002
    const skill2Expensive = await api().post('/api/v1/skill/buy').set(bearer(tokenA)).send({ skillId: 2 });
    expect(skill2Expensive.status).toBe(409);
    expect(skill2Expensive.body.code).toBe(ErrorCodes.GOLD_NOT_ENOUGH);

    // Buy skill 1 (EmpBlast, price 1200) -> succeeds & auto-equips, initializes skillLevels[1] = 1
    const buySkill1 = await api().post('/api/v1/skill/buy').set(bearer(tokenA)).send({ skillId: 1 });
    expect(buySkill1.status).toBe(200);
    expect(buySkill1.body.data).toMatchObject({ skillId: 1, cost: 1200 });
    expect(buySkill1.body.data.save).toMatchObject({
      gold: 100,
      ownedSkills: [0, 1],
      equippedSkill: 1,
      skillLevels: [1, 1, 0, 0],
      version: 17,
    });

    // Re-buy skill 1 -> 4005
    const rebuySkill1 = await api().post('/api/v1/skill/buy').set(bearer(tokenA)).send({ skillId: 1 });
    expect(rebuySkill1.status).toBe(409);
    expect(rebuySkill1.body.code).toBe(ErrorCodes.SKILL_ALREADY_OWNED);

    // Equip skill 0 -> succeeds
    const equipSkill0 = await api().post('/api/v1/skill/equip').set(bearer(tokenA)).send({ skillId: 0 });
    expect(equipSkill0.status).toBe(200);
    expect(equipSkill0.body.data).toMatchObject({ skillId: 0 });
    expect(equipSkill0.body.data.save).toMatchObject({
      ownedSkills: [0, 1],
      equippedSkill: 0,
      skillLevels: [1, 1, 0, 0],
      version: 18,
    });

    // Out of range skillId -> 1001
    const badSkill = await api().post('/api/v1/skill/buy').set(bearer(tokenA)).send({ skillId: 4 });
    expect(badSkill.status).toBe(400);
    expect(badSkill.body.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('supports tactical skill upgrades Lv.1..5 with ownership, gold, and max-level validation', async () => {
    // Player A currently has gold=100, ownedSkills=[0,1], skillLevels=[1,1,0,0], version=18
    // Upgrade unowned skill 2 -> 4006 SKILL_NOT_OWNED
    const unowned = await api().post('/api/v1/skill/upgrade').set(bearer(tokenA)).send({ skillId: 2 });
    expect(unowned.status).toBe(409);
    expect(unowned.body.code).toBe(ErrorCodes.SKILL_NOT_OWNED);

    // Upgrade Medkit (0) Lv.1->2 costs 300 with gold=100 -> 4002 GOLD_NOT_ENOUGH
    const poor = await api().post('/api/v1/skill/upgrade').set(bearer(tokenA)).send({ skillId: 0 });
    expect(poor.status).toBe(409);
    expect(poor.body.code).toBe(ErrorCodes.GOLD_NOT_ENOUGH);
    expect(poor.body.data.save.skillLevels).toEqual([1, 1, 0, 0]);

    // Top up +3000 gold via sync (gold = 3100, version = 19)
    const syncTopup = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenA))
      .send({
        unlockedStage: 2,
        gold: 3100,
        talentLevels: [0, 0, 0, 0, 0, 0, 0, 0],
        ownedWeapons: [0, 1],
        equippedWeapon: 0,
        ownedSkills: [0, 1],
        equippedSkill: 0,
        version: 18,
      });
    expect(syncTopup.status).toBe(200);
    expect(syncTopup.body.data.save.skillLevels).toEqual([1, 1, 0, 0]);

    // Upgrade Medkit (0) all the way from Lv.1 to Lv.5: costs 300, 500, 750, 1100 (total 2650 -> remaining 450)
    const medkitSteps = [
      { newLevel: 2, cost: 300, nextCost: 500, goldLeft: 2800 },
      { newLevel: 3, cost: 500, nextCost: 750, goldLeft: 2300 },
      { newLevel: 4, cost: 750, nextCost: 1100, goldLeft: 1550 },
      { newLevel: 5, cost: 1100, nextCost: 0, goldLeft: 450 },
    ];
    for (const step of medkitSteps) {
      const up = await api().post('/api/v1/skill/upgrade').set(bearer(tokenA)).send({ skillId: 0 });
      expect(up.status).toBe(200);
      expect(up.body.data).toMatchObject({
        skillId: 0,
        newLevel: step.newLevel,
        cost: step.cost,
        nextCost: step.nextCost,
      });
      expect(up.body.data.save.gold).toBe(step.goldLeft);
      expect(up.body.data.save.skillLevels).toEqual([step.newLevel, 1, 0, 0]);
    }

    // Upgrade Medkit (0) past max level 5 -> 4007 SKILL_MAX_LEVEL
    const maxed = await api().post('/api/v1/skill/upgrade').set(bearer(tokenA)).send({ skillId: 0 });
    expect(maxed.status).toBe(409);
    expect(maxed.body.code).toBe(ErrorCodes.SKILL_MAX_LEVEL);
    expect(maxed.body.data.save.skillLevels).toEqual([5, 1, 0, 0]);

    // Upgrade EmpBlast (1) Lv.1->2 costs 450 (exact remaining gold -> 0, nextCost 700)
    const upEmp = await api().post('/api/v1/skill/upgrade').set(bearer(tokenA)).send({ skillId: 1 });
    expect(upEmp.status).toBe(200);
    expect(upEmp.body.data).toMatchObject({ skillId: 1, newLevel: 2, cost: 450, nextCost: 700 });
    expect(upEmp.body.data.save).toMatchObject({ gold: 0, skillLevels: [5, 2, 0, 0] });

    // Out-of-range skillId -> 1001
    const badUpgrade = await api().post('/api/v1/skill/upgrade').set(bearer(tokenA)).send({ skillId: 4 });
    expect(badUpgrade.status).toBe(400);
    expect(badUpgrade.body.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('rejects talent upgrade when gold is insufficient', async () => {
    tokenB = (await login('player-b', 'Tom')).token;
    const res = await api().post('/api/v1/talent/upgrade').set(bearer(tokenB)).send({ talentIndex: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(ErrorCodes.GOLD_NOT_ENOUGH);
    expect(res.body.data.save.gold).toBe(0);
  });

  it('save/sync enforces version lock, weapons, skills, 8 talents, 5 stages; max-level talent is rejected', async () => {
    tokenC = (await login('player-c', '阿')).token;

    // Legacy 4-length talentLevels is gracefully padded to 8; omitted weapons/skills/skillLevels fallback safely
    const sync = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 1, gold: 30, talentLevels: [0, 0, 5, 0], version: 1 });
    expect(sync.status).toBe(200);
    expect(sync.body.data.save).toEqual({
      unlockedStage: 1,
      gold: 30,
      talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
      ownedWeapons: [0],
      equippedWeapon: 0,
      ownedSkills: [0],
      equippedSkill: 0,
      skillLevels: [1, 0, 0, 0],
      firstRunTrialDone: false,
      version: 2,
    });

    // Offline weapon 1 (1800) + skill 1 (1200) purchase = exactly 3000 wealth delta (allowed); skillLevels normalizes [1, 1, 0, 0]
    const syncLoadout = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 30,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedWeapons: [0, 1],
        equippedWeapon: 1,
        ownedSkills: [0, 1],
        equippedSkill: 1,
        firstRunTrialDone: true,
        version: 2,
      });
    expect(syncLoadout.status).toBe(200);
    expect(syncLoadout.body.data.save).toEqual({
      unlockedStage: 1,
      gold: 30,
      talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
      ownedWeapons: [0, 1],
      equippedWeapon: 1,
      ownedSkills: [0, 1],
      equippedSkill: 1,
      skillLevels: [1, 1, 0, 0],
      firstRunTrialDone: true,
      version: 3,
    });

    // Offline skill upgrade wealth audit: EmpBlast Lv.1->5 costs 450+700+1000+1400 = 3550 > 3000 -> rejected!
    const inflatedSkillUpgrade = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 30,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedWeapons: [0, 1],
        equippedWeapon: 1,
        ownedSkills: [0, 1],
        equippedSkill: 1,
        skillLevels: [1, 5, 0, 0],
        version: 3,
      });
    expect(inflatedSkillUpgrade.status).toBe(400);
    expect(inflatedSkillUpgrade.body.code).toBe(ErrorCodes.SAVE_INVALID);

    // Non-zero skillLevel for unowned skill 2 -> rejected!
    const unownedSkillLevel = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 30,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedWeapons: [0, 1],
        equippedWeapon: 1,
        ownedSkills: [0, 1],
        equippedSkill: 1,
        skillLevels: [1, 1, 2, 0],
        version: 3,
      });
    expect(unownedSkillLevel.status).toBe(400);
    expect(unownedSkillLevel.body.code).toBe(ErrorCodes.SAVE_INVALID);

    // Offline skill inflation (+3800 for RiotShield > 3000 sync cap) is caught by wealth audit
    const inflatedSkill = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 30,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedWeapons: [0, 1],
        equippedWeapon: 1,
        ownedSkills: [0, 1, 3],
        equippedSkill: 3,
        version: 3,
      });
    expect(inflatedSkill.status).toBe(400);
    expect(inflatedSkill.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const missingStarterSkill = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 30,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedSkills: [1],
        equippedSkill: 1,
        version: 3,
      });
    expect(missingStarterSkill.status).toBe(400);
    expect(missingStarterSkill.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const unownedEquippedSkill = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 30,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedSkills: [0, 1],
        equippedSkill: 2,
        version: 3,
      });
    expect(unownedEquippedSkill.status).toBe(400);
    expect(unownedEquippedSkill.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const stale = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 1, gold: 30, talentLevels: [0, 0, 5, 0, 0, 0, 0, 0], version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe(ErrorCodes.SAVE_VERSION_CONFLICT);
    expect(stale.body.data.save.version).toBe(3);

    const negative = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 1, gold: -1, talentLevels: [0, 0, 5, 0, 0, 0, 0, 0], version: 3 });
    expect(negative.status).toBe(400);
    expect(negative.body.code).toBe(ErrorCodes.VALIDATION_ERROR);

    const stageOutOfRange = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 6, gold: 0, talentLevels: [0, 0, 5, 0, 0, 0, 0, 0], version: 3 });
    expect(stageOutOfRange.status).toBe(400);

    const missingStarterWeapon = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 50,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedWeapons: [1],
        equippedWeapon: 1,
        version: 3,
      });
    expect(missingStarterWeapon.status).toBe(400);
    expect(missingStarterWeapon.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const unownedEquipped = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({
        unlockedStage: 1,
        gold: 50,
        talentLevels: [0, 0, 5, 0, 0, 0, 0, 0],
        ownedWeapons: [0, 1],
        equippedWeapon: 3,
        version: 3,
      });
    expect(unownedEquipped.status).toBe(400);
    expect(unownedEquipped.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const overMax = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 1, gold: 0, talentLevels: [0, 0, 6, 0, 0, 0, 0, 0], version: 3 });
    expect(overMax.status).toBe(400);
    expect(overMax.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const overMaxNewTalent = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 1, gold: 0, talentLevels: [0, 0, 5, 0, 0, 0, 0, 6], version: 3 });
    expect(overMaxNewTalent.status).toBe(400);
    expect(overMaxNewTalent.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const inflated = await api()
      .post('/api/v1/save/sync')
      .set(bearer(tokenC))
      .send({ unlockedStage: 1, gold: 999999, talentLevels: [0, 0, 5, 0, 0, 0, 0, 0], version: 3 });
    expect(inflated.status).toBe(400);
    expect(inflated.body.code).toBe(ErrorCodes.SAVE_INVALID);

    const maxLevel = await api().post('/api/v1/talent/upgrade').set(bearer(tokenC)).send({ talentIndex: 2 });
    expect(maxLevel.status).toBe(409);
    expect(maxLevel.body.code).toBe(ErrorCodes.TALENT_MAX_LEVEL);
  });

  it('supports wave-fast victory clears and progression through stages 4 and 5', async () => {
    const tokenD = (await login('player-d-stages', '五关达人')).token;

    // Progress through stages 1..5 with wave-based fast clear (minVictorySeconds = 18) & tighter gold caps
    const stageTests = [
      { stage: 1, minSec: 18, clearGold: 110, expectedCapAt18s: 53, nextUnlocked: 2, newlyUnlocked: 2 },
      { stage: 2, minSec: 18, clearGold: 170, expectedCapAt18s: 62, nextUnlocked: 3, newlyUnlocked: 3 },
      { stage: 3, minSec: 18, clearGold: 240, expectedCapAt18s: 71, nextUnlocked: 4, newlyUnlocked: 4 },
      { stage: 4, minSec: 18, clearGold: 330, expectedCapAt18s: 82, nextUnlocked: 5, newlyUnlocked: 5 },
      { stage: 5, minSec: 18, clearGold: 450, expectedCapAt18s: 92, nextUnlocked: 5, newlyUnlocked: 0 },
    ];

    for (const s of stageTests) {
      const start = await api().post('/api/v1/run/start').set(bearer(tokenD)).send({ stageIndex: s.stage });
      expect(start.status).toBe(200);
      const runId = start.body.data.runId as string;

      // 1 second under minVictorySeconds (17s) should fail
      advance(s.minSec - 1);
      const tooShort = await api()
        .post('/api/v1/run/finish')
        .set(bearer(tokenD))
        .send({ runId, stageIndex: s.stage, victory: true, elapsedSeconds: s.minSec - 1, kills: 10, collectedGold: 10, usedRevive: false, clearedWaves: 5 });
      expect(tooShort.status).toBe(400);
      expect(tooShort.body.code).toBe(ErrorCodes.RUN_TIME_INVALID);

      // Exact minVictorySeconds (18s) wave-fast clear succeeds; excess gold is tightly capped
      advance(1);
      const fin = await api()
        .post('/api/v1/run/finish')
        .set(bearer(tokenD))
        .send({ runId, stageIndex: s.stage, victory: true, elapsedSeconds: s.minSec, kills: 100, collectedGold: 200, usedRevive: false, clearedWaves: 5 });
      expect(fin.status).toBe(200);
      expect(fin.body.data.reward).toMatchObject({
        stageIndex: s.stage,
        victory: true,
        collectedGold: s.expectedCapAt18s,
        goldCapped: true,
        clearGold: s.clearGold,
        newlyUnlockedStage: s.newlyUnlocked,
      });
      expect(fin.body.data.save.unlockedStage).toBe(s.nextUnlocked);
      expect(fin.body.data.save.firstRunTrialDone).toBe(true);
    }

    const stage6 = await api().post('/api/v1/run/start').set(bearer(tokenD)).send({ stageIndex: 6 });
    expect(stage6.status).toBe(400);
    expect(stage6.body.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('remote config returns array-based ad units without auth', async () => {
    const res = await api().get('/api/v1/config/remote');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      minClientVersion: '1.0.0',
      adsEnabled: true,
      adUnits: [
        { placement: 'levelup_refresh', adUnitId: 'adunit-refresh' },
        { placement: 'levelup_take_all', adUnitId: 'adunit-take-all' },
        { placement: 'ad_revive', adUnitId: 'adunit-revive' },
        { placement: 'ad_double_gold', adUnitId: 'adunit-double' },
        { placement: 'talent_reset', adUnitId: 'adunit-talent-reset' },
        { placement: 'weapon_trial', adUnitId: 'adunit-weapon-trial' },
      ],
      notice: '欢迎来到都市割草大作战',
    });
  });

  it('leaderboard is sorted, masked and returns myRank', async () => {
    const res = await api().get('/api/v1/leaderboard?limit=50').set(bearer(tokenB));
    expect(res.status).toBe(200);
    const { entries, myRank, me } = res.body.data;
    expect(Array.isArray(entries)).toBe(true);
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({ rank: 1, nickname: '五**人', unlockedStage: 5, totalKills: 500, bestClearSeconds: 18, isMe: false });
    expect(entries[1]).toMatchObject({ rank: 2, nickname: '张*丰', unlockedStage: 2, totalKills: 420, bestClearSeconds: 150, isMe: false });
    expect(entries[2]).toMatchObject({ rank: 3, nickname: 'T*m', unlockedStage: 1, totalKills: 0, bestClearSeconds: 0, isMe: true });
    expect(entries[3]).toMatchObject({ rank: 4, nickname: '阿*' });
    expect(myRank).toBe(3);
    expect(me).toMatchObject({ rank: 3, isMe: true });

    const top = await api().get('/api/v1/leaderboard?limit=1').set(bearer(tokenC));
    expect(top.body.data.entries).toHaveLength(1);
    expect(top.body.data.myRank).toBe(4);

    const bad = await api().get('/api/v1/leaderboard?limit=0').set(bearer(tokenA));
    expect(bad.status).toBe(400);
  });

  it('unknown routes return the unified envelope', async () => {
    const res = await api().get('/api/v1/nope').set(bearer(tokenA));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(ErrorCodes.NOT_FOUND);
  });
});

describe('config switches and rate limiting', () => {
  it('ADS_ENABLED=false turns ads off for review builds', async () => {
    const app = await buildApp({ config: testConfig({ ADS_ENABLED: 'false' }), clock });
    await app.ready();
    const res = await request(app.server).get('/api/v1/config/remote');
    expect(res.body.data.adsEnabled).toBe(false);
    await app.close();
  });

  it('login endpoint is rate limited with the unified error code', async () => {
    const app = await buildApp({ config: testConfig({ LOGIN_RATE_LIMIT_MAX: '2' }), clock });
    await app.ready();
    const send = () => request(app.server).post('/api/v1/auth/wx-login').send({ code: 'spam' });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    const limited = await send();
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe(ErrorCodes.RATE_LIMITED);
    await app.close();
  });

  it('production config refuses mock login and weak secrets', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', DEV_MOCK_LOGIN: 'true', JWT_SECRET: 'x'.repeat(40) })).toThrow();
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'short', WX_APP_ID: 'a', WX_APP_SECRET: 'b' })).toThrow();
  });
});

describe('legacy v1 SQLite migration', () => {
  it('safely migrates a v1 database preserving user data and unlocking stages 4-5, 8 talents, 4 weapons', async () => {
    const tmpDir = 'D:\\an\\tmp';
    fs.mkdirSync(tmpDir, { recursive: true });
    const dbFile = path.join(tmpDir, `cs-migrate-test-${Date.now()}.db`);

    try {
      // Seed a legacy v1 DB with old CHECK(unlocked_stage BETWEEN 1 AND 3) and 4 talents
      const raw = new Database(dbFile);
      raw.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          openid TEXT NOT NULL UNIQUE,
          nickname TEXT,
          avatar_url TEXT,
          created_at INTEGER NOT NULL,
          last_login_at INTEGER NOT NULL
        );
        CREATE TABLE saves (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          unlocked_stage INTEGER NOT NULL DEFAULT 1 CHECK (unlocked_stage BETWEEN 1 AND 3),
          gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
          talent_attack INTEGER NOT NULL DEFAULT 0 CHECK (talent_attack BETWEEN 0 AND 10),
          talent_max_hp INTEGER NOT NULL DEFAULT 0 CHECK (talent_max_hp BETWEEN 0 AND 10),
          talent_move_speed INTEGER NOT NULL DEFAULT 0 CHECK (talent_move_speed BETWEEN 0 AND 5),
          talent_gold_gain INTEGER NOT NULL DEFAULT 0 CHECK (talent_gold_gain BETWEEN 0 AND 5),
          version INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
      `);
      raw
        .prepare('INSERT INTO users (id, openid, nickname, created_at, last_login_at) VALUES (1, ?, ?, 1000, 1000)')
        .run('mock_legacy_openid', '老玩家');
      raw
        .prepare(
          'INSERT INTO saves (user_id, unlocked_stage, gold, talent_attack, talent_max_hp, talent_move_speed, talent_gold_gain, version, updated_at) VALUES (1, 3, 3500, 10, 8, 5, 4, 12, 1000)',
        )
        .run();
      raw.close();

      // Open via buildApp which runs SCHEMA_SQL + migrateSchema
      const app = await buildApp({
        config: testConfig({ DB_PATH: dbFile }),
        clock,
        wxCodeExchanger: async () => ({ openid: 'mock_legacy_openid' }),
      });
      await app.ready();

      try {
        const loginRes = await request(app.server).post('/api/v1/auth/wx-login').send({ code: 'legacy' });
        expect(loginRes.status).toBe(200);
        expect(loginRes.body.data.isNewUser).toBe(false);
        expect(loginRes.body.data.save).toEqual({
          unlockedStage: 3,
          gold: 3500,
          talentLevels: [10, 8, 5, 4, 0, 0, 0, 0],
          ownedWeapons: [0],
          equippedWeapon: 0,
          ownedSkills: [0],
          equippedSkill: 0,
          skillLevels: [1, 0, 0, 0],
          firstRunTrialDone: false,
          version: 12,
        });

        const token = loginRes.body.data.token as string;
        const headers = { Authorization: `Bearer ${token}` };

        // Upgrade new talent 7
        const up = await request(app.server).post('/api/v1/talent/upgrade').set(headers).send({ talentIndex: 7 });
        expect(up.status).toBe(200);
        expect(up.body.data.save.talentLevels[7]).toBe(1);

        // Buy weapon 1 (rebalanced price 1800)
        const buy = await request(app.server).post('/api/v1/weapon/buy').set(headers).send({ weaponId: 1 });
        expect(buy.status).toBe(200);
        expect(buy.body.data.save.ownedWeapons).toEqual([0, 1]);
        expect(buy.body.data.save.equippedWeapon).toBe(1);

        // Buy skill 1 (price 1200)
        const buySkill = await request(app.server).post('/api/v1/skill/buy').set(headers).send({ skillId: 1 });
        expect(buySkill.status).toBe(200);
        expect(buySkill.body.data.save.ownedSkills).toEqual([0, 1]);
        expect(buySkill.body.data.save.equippedSkill).toBe(1);

        // Sync stage to 4 (verifies CHECK constraint relaxed to 1..5)
        const sync4 = await request(app.server)
          .post('/api/v1/save/sync')
          .set(headers)
          .send({
            unlockedStage: 4,
            gold: buySkill.body.data.save.gold,
            talentLevels: buySkill.body.data.save.talentLevels,
            ownedWeapons: [0, 1],
            equippedWeapon: 1,
            ownedSkills: [0, 1],
            equippedSkill: 1,
            firstRunTrialDone: false,
            version: buySkill.body.data.save.version,
          });
        expect(sync4.status).toBe(200);
        expect(sync4.body.data.save.unlockedStage).toBe(4);
      } finally {
        await app.close();
      }
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(dbFile + suffix);
        } catch {
          // ignore
        }
      }
    }
  });

  it('idempotently adds owned_skills and equipped_skill columns to an existing v11 database', async () => {
    const tmpDir = 'D:\\an\\tmp';
    fs.mkdirSync(tmpDir, { recursive: true });
    const dbFile = path.join(tmpDir, `cs-migrate-v11-test-${Date.now()}.db`);

    try {
      const raw = new Database(dbFile);
      raw.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          openid TEXT NOT NULL UNIQUE,
          nickname TEXT,
          avatar_url TEXT,
          created_at INTEGER NOT NULL,
          last_login_at INTEGER NOT NULL
        );
        CREATE TABLE saves (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          unlocked_stage INTEGER NOT NULL DEFAULT 1 CHECK (unlocked_stage BETWEEN 1 AND 5),
          gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
          talent_attack INTEGER NOT NULL DEFAULT 0 CHECK (talent_attack BETWEEN 0 AND 10),
          talent_max_hp INTEGER NOT NULL DEFAULT 0 CHECK (talent_max_hp BETWEEN 0 AND 10),
          talent_move_speed INTEGER NOT NULL DEFAULT 0 CHECK (talent_move_speed BETWEEN 0 AND 5),
          talent_gold_gain INTEGER NOT NULL DEFAULT 0 CHECK (talent_gold_gain BETWEEN 0 AND 5),
          talent_magnet INTEGER NOT NULL DEFAULT 0 CHECK (talent_magnet BETWEEN 0 AND 5),
          talent_radar INTEGER NOT NULL DEFAULT 0 CHECK (talent_radar BETWEEN 0 AND 5),
          talent_dash_mine INTEGER NOT NULL DEFAULT 0 CHECK (talent_dash_mine BETWEEN 0 AND 5),
          talent_airdrop INTEGER NOT NULL DEFAULT 0 CHECK (talent_airdrop BETWEEN 0 AND 5),
          owned_weapons TEXT NOT NULL DEFAULT '[0]',
          equipped_weapon INTEGER NOT NULL DEFAULT 0 CHECK (equipped_weapon BETWEEN 0 AND 3),
          first_run_trial_done INTEGER NOT NULL DEFAULT 0 CHECK (first_run_trial_done IN (0, 1)),
          version INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
      `);
      raw
        .prepare('INSERT INTO users (id, openid, nickname, created_at, last_login_at) VALUES (1, ?, ?, 1000, 1000)')
        .run('mock_v11_openid', 'v11老兵');
      raw
        .prepare(
          "INSERT INTO saves (user_id, unlocked_stage, gold, owned_weapons, equipped_weapon, first_run_trial_done, version, updated_at) VALUES (1, 4, 2000, '[0,1]', 1, 1, 5, 1000)",
        )
        .run();
      raw.close();

      // Open twice to verify idempotency
      for (const pass of [1, 2]) {
        const app = await buildApp({
          config: testConfig({ DB_PATH: dbFile }),
          clock,
          wxCodeExchanger: async () => ({ openid: 'mock_v11_openid' }),
        });
        await app.ready();
        try {
          const loginRes = await request(app.server).post('/api/v1/auth/wx-login').send({ code: 'v11' });
          expect(loginRes.status).toBe(200);
          expect(loginRes.body.data.save).toMatchObject({
            unlockedStage: 4,
            ownedWeapons: [0, 1],
            equippedWeapon: 1,
            ownedSkills: pass === 1 ? [0] : [0, 1],
            equippedSkill: pass === 1 ? 0 : 1,
            skillLevels: pass === 1 ? [1, 0, 0, 0] : [1, 1, 0, 0],
            firstRunTrialDone: true,
          });
          if (pass === 1) {
            const buy = await request(app.server)
              .post('/api/v1/skill/buy')
              .set({ Authorization: `Bearer ${loginRes.body.data.token as string}` })
              .send({ skillId: 1 });
            expect(buy.status).toBe(200);
            expect(buy.body.data.save).toMatchObject({
              gold: 800,
              ownedSkills: [0, 1],
              equippedSkill: 1,
              skillLevels: [1, 1, 0, 0],
              version: 6,
            });
          }
        } finally {
          await app.close();
        }
      }
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(dbFile + suffix);
        } catch {
          // ignore
        }
      }
    }
  });

  it('idempotently adds skill_levels to an existing v12 database and normalizes owned skills to >= 1', async () => {
    const tmpDir = 'D:\\an\\tmp';
    fs.mkdirSync(tmpDir, { recursive: true });
    const dbFile = path.join(tmpDir, `cs-migrate-v12-test-${Date.now()}.db`);

    try {
      const raw = new Database(dbFile);
      raw.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          openid TEXT NOT NULL UNIQUE,
          nickname TEXT,
          avatar_url TEXT,
          created_at INTEGER NOT NULL,
          last_login_at INTEGER NOT NULL
        );
        CREATE TABLE saves (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          unlocked_stage INTEGER NOT NULL DEFAULT 1 CHECK (unlocked_stage BETWEEN 1 AND 5),
          gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
          talent_attack INTEGER NOT NULL DEFAULT 0 CHECK (talent_attack BETWEEN 0 AND 10),
          talent_max_hp INTEGER NOT NULL DEFAULT 0 CHECK (talent_max_hp BETWEEN 0 AND 10),
          talent_move_speed INTEGER NOT NULL DEFAULT 0 CHECK (talent_move_speed BETWEEN 0 AND 5),
          talent_gold_gain INTEGER NOT NULL DEFAULT 0 CHECK (talent_gold_gain BETWEEN 0 AND 5),
          talent_magnet INTEGER NOT NULL DEFAULT 0 CHECK (talent_magnet BETWEEN 0 AND 5),
          talent_radar INTEGER NOT NULL DEFAULT 0 CHECK (talent_radar BETWEEN 0 AND 5),
          talent_dash_mine INTEGER NOT NULL DEFAULT 0 CHECK (talent_dash_mine BETWEEN 0 AND 5),
          talent_airdrop INTEGER NOT NULL DEFAULT 0 CHECK (talent_airdrop BETWEEN 0 AND 5),
          owned_weapons TEXT NOT NULL DEFAULT '[0]',
          equipped_weapon INTEGER NOT NULL DEFAULT 0 CHECK (equipped_weapon BETWEEN 0 AND 3),
          owned_skills TEXT NOT NULL DEFAULT '[0]',
          equipped_skill INTEGER NOT NULL DEFAULT 0 CHECK (equipped_skill BETWEEN 0 AND 3),
          first_run_trial_done INTEGER NOT NULL DEFAULT 0 CHECK (first_run_trial_done IN (0, 1)),
          version INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
      `);
      raw
        .prepare('INSERT INTO users (id, openid, nickname, created_at, last_login_at) VALUES (1, ?, ?, 1000, 1000)')
        .run('mock_v12_openid', 'v12老兵');
      raw
        .prepare(
          "INSERT INTO saves (user_id, unlocked_stage, gold, owned_weapons, equipped_weapon, owned_skills, equipped_skill, first_run_trial_done, version, updated_at) VALUES (1, 3, 1000, '[0,1]', 1, '[0,1]', 1, 1, 8, 1000)",
        )
        .run();
      raw.close();

      for (const pass of [1, 2]) {
        const app = await buildApp({
          config: testConfig({ DB_PATH: dbFile }),
          clock,
          wxCodeExchanger: async () => ({ openid: 'mock_v12_openid' }),
        });
        await app.ready();
        try {
          const loginRes = await request(app.server).post('/api/v1/auth/wx-login').send({ code: 'v12' });
          expect(loginRes.status).toBe(200);
          expect(loginRes.body.data.save).toMatchObject({
            ownedSkills: [0, 1],
            equippedSkill: 1,
            skillLevels: pass === 1 ? [1, 1, 0, 0] : [1, 2, 0, 0],
          });
          if (pass === 1) {
            const up = await request(app.server)
              .post('/api/v1/skill/upgrade')
              .set({ Authorization: `Bearer ${loginRes.body.data.token as string}` })
              .send({ skillId: 1 });
            expect(up.status).toBe(200);
            expect(up.body.data).toMatchObject({ skillId: 1, newLevel: 2, cost: 450, nextCost: 700 });
            expect(up.body.data.save).toMatchObject({ gold: 550, skillLevels: [1, 2, 0, 0], version: 9 });
          }
        } finally {
          await app.close();
        }
      }
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(dbFile + suffix);
        } catch {
          // ignore
        }
      }
    }
  });
});
