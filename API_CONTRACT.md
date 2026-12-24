# API 契约 · 都市割草大作战后端 v1

所有接口：

- Base URL：`https://<你的域名>`，业务接口统一前缀 `/api/v1`
- 请求体：`Content-Type: application/json`（`UnityWebRequest` 必须手动设置该 Header）
- 鉴权：除 `/health`、`/api/v1/auth/wx-login`、`/api/v1/config/remote` 外，都要带 `Authorization: Bearer <token>`
- 响应外层固定为 `{ "code": 0, "message": "ok", "data": { ... } }`。所有字段名固定，集合一律用数组，不返回动态 Key 的 Map，`JsonUtility` 可以直接解析
- 出错时 HTTP 状态码为 4xx/5xx，响应体仍是同样的外层结构，`data` 为 `null` 或附带最新存档（见错误码表）。`UnityWebRequest` 遇到 4xx 时 `result == ProtocolError`，此时仍要读取 `downloadHandler.text` 解析 `code`

## 错误码

| code | HTTP | 含义 | data |
|---|---|---|---|
| 0 | 200 | 成功 | 业务数据 |
| 1001 | 400 | 参数校验失败（含负金币、越界关卡、非法 JSON） | null |
| 1002 | 401 | 未登录 / token 无效或过期，需重新登录 | null |
| 1003 | 429 | 请求过于频繁 | null |
| 1004 | 404 | 接口不存在 | null |
| 2001 | 401/502/503 | 微信登录失败 | null |
| 3001 | 409 | 存档版本冲突 | `{ save }` 服务端最新存档 |
| 3002 | 400 | 存档同步数据不合法（天赋超上限、跨关解锁、金币异常增长） | null |
| 4001 | 409 | 天赋已满级 | `{ save }` |
| 4002 | 409 | 金币不足 | `{ save }` |
| 4003 | 409 | 武器已拥有 | `{ save }` |
| 4004 | 409 | 武器未拥有 | `{ save }` |
| 4005 | 409 | 局外技能已拥有 | `{ save }` |
| 4006 | 409 | 局外技能未拥有 | `{ save }` |
| 4007 | 409 | 局外技能已满级 | `{ save }` |
| 5001 | 403 | 关卡未解锁 | null |
| 5002 | 404 | 对局不存在或不属于当前玩家 | null |
| 5003 | 409 | 对局已结算（重复提交） | null |
| 5004 | 400 | stageIndex 与开局不一致 | null |
| 5005 | 400 | 对局耗时不合法（超过服务端时间差，或胜利耗时过短） | null |
| 5006 | 409 | 对局已过期（开局超过 2 小时） | null |
| 6001 | 400 | 非法广告位 | null |
| 6002 | 400 | 该广告位必须带 runId | null |
| 6003 | 409 | 本局已领取（双倍）/ 已复活 | null |
| 6004 | 409 | 对局尚未结算，不能领双倍 | null |
| 6005 | 409 | 对局已结算，不能复活 | null |
| 9999 | 500 | 服务端内部错误 | null |

## SaveData

```json
{
  "unlockedStage": 1,
  "gold": 0,
  "talentLevels": [0, 0, 0, 0, 0, 0, 0, 0],
  "ownedWeapons": [0],
  "equippedWeapon": 0,
  "ownedSkills": [0],
  "equippedSkill": 0,
  "skillLevels": [1, 0, 0, 0],
  "firstRunTrialDone": false,
  "version": 1
}
```

### 天赋表（8 项）

| 下标 | 天赋 | 上限 | 升级费用（lv = 当前等级） |
|---|---|---|---|
| 0 | Attack 改装扳手 | 10 | `50 + lv * 45` |
| 1 | MaxHp 加厚卫衣 | 10 | `50 + lv * 45` |
| 2 | MoveSpeed 潮牌跑鞋 | 5 | `70 + lv * 60` |
| 3 | GoldGain 加班补贴 | 5 | `70 + lv * 60` |
| 4 | Magnet 超级磁铁 | 5 | `80 + lv * 70` |
| 5 | Radar 盲盒雷达 | 5 | `80 + lv * 70` |
| 6 | DashMine 闪避反击 | 5 | `90 + lv * 80` |
| 7 | Airdrop 开局空投 | 5 | `100 + lv * 90` |

### 武器表（4 把）

| weaponId | 名称 | 价格 | 说明 |
|---|---|---|---|
| 0 | 战术手枪 | 0 | 初始免费拥有 |
| 1 | 突击步枪 | 1800 | 金币购买 |
| 2 | 暴走机枪 | 5500 | 金币购买 |
| 3 | 巴雷特重狙 | 12000 | 金币购买 |

### 局外战术技能表（4 项，上限 Lv.5）

| skillId | Key | 名称 | 解锁价 | Lv.1->2 / 2->3 / 3->4 / 4->5 升级价 | 说明 |
|---|---|---|---|---|---|
| 0 | Medkit | 急救医疗包 | 0 | `300 / 500 / 750 / 1100` | 初始免费拥有（Lv.1） |
| 1 | EmpBlast | 电磁震撼弹 | 1200 | `450 / 700 / 1000 / 1400` | 金币购买解锁（Lv.1） |
| 2 | Adrenaline | 狂暴肾上腺素 | 2400 | `600 / 900 / 1300 / 1800` | 金币购买解锁（Lv.1） |
| 3 | RiotShield | 防爆力场盾 | 3800 | `750 / 1100 / 1550 / 2100` | 金币购买解锁（Lv.1） |

每次服务端写存档 `version + 1`。客户端要保存最近一次拿到的 `version`，`/save/sync` 时原样带回。`firstRunTrialDone` 初始为 `false`，首次完成 `POST /api/v1/run/finish` 后自动置为 `true`。

---

## GET /health

```json
{ "code": 0, "message": "ok", "data": { "status": "ok", "serverTime": 1735732800 } }
```

## POST /api/v1/auth/wx-login

客户端先调用 `wx.login` 拿到 `code`，再请求本接口。服务端用 `code` 调微信 `jscode2session` 换取 openid，不接受前端传 openid。`DEV_MOCK_LOGIN=true` 时不调用微信接口，同一个 code 固定映射到同一个测试账号。

请求：
```json
{ "code": "0a3Xxx...", "nickname": "张三丰", "avatarUrl": "https://thirdwx.qlogo.cn/..." }
```
`nickname`、`avatarUrl` 可选，传空字符串视为未传。`avatarUrl` 只接受 https，不合法时忽略。

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIs...",
    "expiresIn": 604800,
    "isNewUser": true,
    "save": {
      "unlockedStage": 1,
      "gold": 0,
      "talentLevels": [0, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0],
      "equippedWeapon": 0,
      "ownedSkills": [0],
      "equippedSkill": 0,
      "skillLevels": [1, 0, 0, 0],
      "firstRunTrialDone": false,
      "version": 1
    }
  }
}
```

## GET /api/v1/save

```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 400,
      "talentLevels": [0, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0],
      "equippedWeapon": 0,
      "firstRunTrialDone": true,
      "version": 3
    }
  }
}
```

## POST /api/v1/save/sync

把客户端本地存档合并到云端。请求体就是 SaveData，`version` 为客户端最后一次拿到的服务端版本号。

请求：
```json
{
  "unlockedStage": 1,
  "gold": 30,
  "talentLevels": [0, 0, 5, 0, 0, 0, 0, 0],
  "ownedWeapons": [0, 1],
  "equippedWeapon": 1,
  "firstRunTrialDone": false,
  "version": 1
}
```

规则：
- `version` 必须等于服务端当前版本，否则返回 `3001` 和服务端最新存档，客户端应以服务端存档覆盖本地
- 字段范围：`unlockedStage` 1..5，`gold >= 0`，`talentLevels` 长度 8（兼容旧版长度 4 自动右侧补 0）且不超过各自上限
- `ownedWeapons` 必须包含 `0` 且元素均为 `0..3`；`equippedWeapon` 必须在 `ownedWeapons` 内（可选，未传时沿用服务端值）
- `ownedSkills` 必须包含 `0` 且元素均为 `0..3`；`equippedSkill` 必须在 `ownedSkills` 内（可选，未传时沿用服务端值）
- `skillLevels` 长度 4，元素 `0..5`，未拥有技能必须为 `0`，已拥有技能自动规范为 `>= 1`（可选，未传时沿用服务端值）
- `unlockedStage` 每次同步最多比服务端高 1
- "总财富"（金币 + 天赋已花费金币 + 已拥有武器总价 + 已拥有局外技能总价 + 局外技能升级已花费金币）一次最多增加 `SYNC_MAX_GOLD_GAIN`（默认 3000）

成功响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 1,
      "gold": 30,
      "talentLevels": [0, 0, 5, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 1,
      "firstRunTrialDone": false,
      "version": 2
    }
  }
}
```
冲突响应（HTTP 409）：
```json
{
  "code": 3001, "message": "save version conflict",
  "data": {
    "save": {
      "unlockedStage": 1,
      "gold": 30,
      "talentLevels": [0, 0, 5, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 1,
      "firstRunTrialDone": false,
      "version": 2
    }
  }
}
```

## POST /api/v1/talent/upgrade

请求：
```json
{ "talentIndex": 0 }
```
响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 680,
      "talentLevels": [1, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0],
      "equippedWeapon": 0,
      "firstRunTrialDone": true,
      "version": 5
    },
    "talentIndex": 0, "newLevel": 1, "cost": 50, "nextCost": 95
  }
}
```
`talentIndex` 范围 `0..7`。`nextCost` 为 0 表示已满级。金币不足返回 `4002`，满级返回 `4001`（HTTP 409，`data.save` 为当前存档）。

## POST /api/v1/weapon/buy

请求：
```json
{ "weaponId": 1 }
```
规则：
- 校验 `weaponId` 为 `0..3`
- 已拥有返回 `4003`（HTTP 409，`data.save` 为当前存档）
- 金币不足返回 `4002`（HTTP 409，`data.save` 为当前存档）
- 扣减金币、将 `weaponId` 加入 `ownedWeapons`（升序去重）、自动装备（`equippedWeapon = weaponId`）、`version + 1`

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 330,
      "talentLevels": [1, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 1,
      "firstRunTrialDone": true,
      "version": 6
    },
    "weaponId": 1,
    "cost": 1800
  }
}
```

## POST /api/v1/weapon/equip

请求：
```json
{ "weaponId": 0 }
```
规则：
- 校验 `weaponId` 为 `0..3` 且已拥有，未拥有返回 `4004`（HTTP 409，`data.save` 为当前存档）
- 更新 `equippedWeapon`、`version + 1`

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 330,
      "talentLevels": [1, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 0,
      "ownedSkills": [0],
      "equippedSkill": 0,
      "firstRunTrialDone": true,
      "version": 7
    },
    "weaponId": 0
  }
}
```

## POST /api/v1/skill/buy

请求：
```json
{ "skillId": 1 }
```
规则：
- 校验 `skillId` 为 `0..3`
- 已拥有返回 `4005`（HTTP 409，`data.save` 为当前存档）
- 金币不足返回 `4002`（HTTP 409，`data.save` 为当前存档）
- 扣减金币、将 `skillId` 加入 `ownedSkills`（升序去重）、自动装备（`equippedSkill = skillId`）、并将 `skillLevels[skillId]` 置为 `>= 1`、`version + 1`

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 600,
      "talentLevels": [1, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 0,
      "ownedSkills": [0, 1],
      "equippedSkill": 1,
      "skillLevels": [1, 1, 0, 0],
      "firstRunTrialDone": true,
      "version": 8
    },
    "skillId": 1,
    "cost": 1200
  }
}
```

## POST /api/v1/skill/equip

请求：
```json
{ "skillId": 0 }
```
规则：
- 校验 `skillId` 为 `0..3` 且已拥有，未拥有返回 `4006`（HTTP 409，`data.save` 为当前存档）
- 更新 `equippedSkill`、`version + 1`

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 600,
      "talentLevels": [1, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 0,
      "ownedSkills": [0, 1],
      "equippedSkill": 0,
      "skillLevels": [1, 1, 0, 0],
      "firstRunTrialDone": true,
      "version": 9
    },
    "skillId": 0
  }
}
```

## POST /api/v1/skill/upgrade

请求：
```json
{ "skillId": 0 }
```
规则：
- 校验 `skillId` 为 `0..3` 且已拥有，未拥有返回 `4006`（HTTP 409，`data.save` 为当前存档）
- 已满级（Lv.5）返回 `4007`（HTTP 409，`data.save` 为当前存档）
- 金币不足返回 `4002`（HTTP 409，`data.save` 为当前存档）
- 扣减金币、`skillLevels[skillId] + 1`、`version + 1`，`nextCost` 为下一级费用（满级时为 0）

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "save": {
      "unlockedStage": 2,
      "gold": 300,
      "talentLevels": [1, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0, 1],
      "equippedWeapon": 0,
      "ownedSkills": [0, 1],
      "equippedSkill": 0,
      "skillLevels": [2, 1, 0, 0],
      "firstRunTrialDone": true,
      "version": 10
    },
    "skillId": 0,
    "newLevel": 2,
    "cost": 300,
    "nextCost": 500
  }
}
```

## POST /api/v1/run/start

请求：
```json
{ "stageIndex": 1 }
```
响应：
```json
{ "code": 0, "message": "ok", "data": { "runId": "7b0c2a7e-3f7d-4a51-9a63-5f2f7f0d6c11", "serverTime": 1735732800 } }
```
`stageIndex > unlockedStage` 返回 `5001`。

## POST /api/v1/run/finish

请求：
```json
{
  "runId": "7b0c2a7e-3f7d-4a51-9a63-5f2f7f0d6c11",
  "stageIndex": 1,
  "victory": true,
  "elapsedSeconds": 150.4,
  "kills": 320,
  "collectedGold": 80,
  "usedRevive": false,
  "clearedWaves": 5
}
```
- `collectedGold`：局内拾取的金币（已含 GoldGain 加成），**不含通关奖励**，通关奖励由服务端计算
- `clearedWaves`：可选，整数 `0..100`，波次制通关波数
- 每个 `runId` 只能结算一次，重复提交返回 `5003`

服务端校验：
- `elapsedSeconds` 不得超过（服务端开局至今的秒数 + 15s）
- 胜利时 `elapsedSeconds` 至少为 18 秒（适配波次制速通，同时拦截秒杀外挂）
- `collectedGold` 上限 = `ceil(elapsed * 每秒上限 * (1 + GoldGain * 0.1)) + 20`，第 1..5 关每秒上限为 `1.8 / 2.3 / 2.8 / 3.4 / 4.0`，超出部分截断，`goldCapped=true`
- `kills` 上限 = `elapsed * 25`，超出截断
- 胜利时发放 `round(clearGoldReward * (1 + GoldGain * 0.1))`（第 1..5 关基础值为 `110 / 170 / 240 / 330 / 450`，与客户端 `AddGold` 一致），并把 `unlockedStage` 推进到 `min(5, stageIndex + 1)`
- 无论胜负，结算后自动将 `save.firstRunTrialDone` 置为 `true`

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "reward": {
      "runId": "7b0c2a7e-3f7d-4a51-9a63-5f2f7f0d6c11",
      "stageIndex": 1, "victory": true, "elapsedSeconds": 150, "kills": 320,
      "collectedGold": 80, "clearGold": 110, "totalGold": 190,
      "goldCapped": false, "newlyUnlockedStage": 2, "doubleGoldAvailable": true
    },
    "save": {
      "unlockedStage": 2, "gold": 190,
      "talentLevels": [0, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0], "equippedWeapon": 0,
      "ownedSkills": [0], "equippedSkill": 0,
      "firstRunTrialDone": true,
      "version": 2
    }
  }
}
```
`newlyUnlockedStage` 为 0 表示本局没有解锁新关卡。

## POST /api/v1/ad/reward

激励视频播放完成（`onClose` 回调 `isEnded == true`）后调用。

请求：
```json
{ "placement": "ad_double_gold", "runId": "7b0c2a7e-3f7d-4a51-9a63-5f2f7f0d6c11" }
```

| placement | runId | 服务端行为 |
|---|---|---|
| `levelup_refresh` | 可选 | 记录日志，奖励由客户端局内生效 |
| `levelup_take_all` | 可选 | 记录日志，奖励由客户端局内生效 |
| `ad_revive` | 必填，且对局未结算 | 每局 1 次，标记已复活 |
| `ad_double_gold` | 必填，且对局已结算 | 每局 1 次，补发与本局 `totalGold` 等额的金币 |
| `talent_reset` | 可选 | 原子全额退还 8 项天赋已花费金币至 `save.gold`，重置 `talentLevels` 为全 0，`version + 1`，`bonusGold` 返回退还金币数 |
| `weapon_trial` | 可选 | 记录日志，返回 `granted: true, bonusGold: 0, save` |

响应：
```json
{
  "code": 0, "message": "ok",
  "data": {
    "placement": "ad_double_gold", "granted": true, "bonusGold": 200,
    "save": {
      "unlockedStage": 2, "gold": 400,
      "talentLevels": [0, 0, 0, 0, 0, 0, 0, 0],
      "ownedWeapons": [0], "equippedWeapon": 0, "firstRunTrialDone": true,
      "version": 3
    }
  }
}
```
成功和失败的请求都会写入 `ad_logs` 表。

## GET /api/v1/config/remote（无需登录）

```json
{
  "code": 0, "message": "ok",
  "data": {
    "minClientVersion": "1.0.0",
    "adsEnabled": true,
    "adUnits": [
      { "placement": "levelup_refresh", "adUnitId": "adunit-xxxx1" },
      { "placement": "levelup_take_all", "adUnitId": "adunit-xxxx2" },
      { "placement": "ad_revive", "adUnitId": "adunit-xxxx3" },
      { "placement": "ad_double_gold", "adUnitId": "adunit-xxxx4" },
      { "placement": "talent_reset", "adUnitId": "adunit-xxxx5" },
      { "placement": "weapon_trial", "adUnitId": "adunit-xxxx6" }
    ],
    "notice": ""
  }
}
```
`adsEnabled=false` 时客户端应隐藏全部广告入口（审核期使用）。

## GET /api/v1/leaderboard?limit=50

`limit` 范围 1..100，默认 50。排序：`unlockedStage DESC, totalKills DESC, bestClearSeconds ASC`，未通关玩家排在同条件最后，完全相同时按注册先后。

```json
{
  "code": 0, "message": "ok",
  "data": {
    "entries": [
      { "rank": 1, "nickname": "张*丰", "avatarUrl": "", "unlockedStage": 2, "totalKills": 420, "bestClearSeconds": 150, "isMe": false },
      { "rank": 2, "nickname": "T*m", "avatarUrl": "", "unlockedStage": 1, "totalKills": 0, "bestClearSeconds": 0, "isMe": true }
    ],
    "myRank": 2,
    "me": { "rank": 2, "nickname": "T*m", "avatarUrl": "", "unlockedStage": 1, "totalKills": 0, "bestClearSeconds": 0, "isMe": true }
  }
}
```
- `bestClearSeconds`：已通关最高关卡的最快通关秒数，0 表示从未通关
- 昵称脱敏：首尾保留、中间打码；未设置昵称显示为 `玩家0001` 形式

---

## Unity C# DTO 参考（UnityWebRequest + JsonUtility）

`JsonUtility` 不支持泛型外层和 Dictionary，所以每个接口各写一个具体的 Response 类。字段名与 JSON 完全一致，请勿改名。

```csharp
using System;

namespace CartoonSurvivor.Net
{
    // ---------- 通用 ----------
    [Serializable] public class SaveDataDto
    {
        public int unlockedStage = 1;
        public int gold;
        public int[] talentLevels = new int[8];
        public int[] ownedWeapons = new int[] { 0 };
        public int equippedWeapon;
        public int[] ownedSkills = new int[] { 0 };
        public int equippedSkill;
        public int[] skillLevels = new int[] { 1, 0, 0, 0 };
        public bool firstRunTrialDone;
        public int version = 1;
    }

    /// <summary>只读 code/message，用于先判断成功与否</summary>
    [Serializable] public class ApiStatus { public int code; public string message; }

    [Serializable] public class SaveHolder { public SaveDataDto save; }
    [Serializable] public class SaveResponse { public int code; public string message; public SaveHolder data; }

    // ---------- 登录 ----------
    [Serializable] public class WxLoginRequest { public string code; public string nickname; public string avatarUrl; }
    [Serializable] public class WxLoginData { public string token; public int expiresIn; public bool isNewUser; public SaveDataDto save; }
    [Serializable] public class WxLoginResponse { public int code; public string message; public WxLoginData data; }

    // ---------- 天赋 ----------
    [Serializable] public class TalentUpgradeRequest { public int talentIndex; }
    [Serializable] public class TalentUpgradeData { public SaveDataDto save; public int talentIndex; public int newLevel; public int cost; public int nextCost; }
    [Serializable] public class TalentUpgradeResponse { public int code; public string message; public TalentUpgradeData data; }

    // ---------- 武器 ----------
    [Serializable] public class WeaponActionRequest { public int weaponId; }
    [Serializable] public class WeaponBuyData { public SaveDataDto save; public int weaponId; public int cost; }
    [Serializable] public class WeaponBuyResponse { public int code; public string message; public WeaponBuyData data; }
    [Serializable] public class WeaponEquipData { public SaveDataDto save; public int weaponId; }
    [Serializable] public class WeaponEquipResponse { public int code; public string message; public WeaponEquipData data; }

    // ---------- 局外技能 ----------
    [Serializable] public class SkillActionRequest { public int skillId; }
    [Serializable] public class SkillBuyData { public SaveDataDto save; public int skillId; public int cost; }
    [Serializable] public class SkillBuyResponse { public int code; public string message; public SkillBuyData data; }
    [Serializable] public class SkillEquipData { public SaveDataDto save; public int skillId; }
    [Serializable] public class SkillEquipResponse { public int code; public string message; public SkillEquipData data; }
    [Serializable] public class SkillUpgradeData { public SaveDataDto save; public int skillId; public int newLevel; public int cost; public int nextCost; }
    [Serializable] public class SkillUpgradeResponse { public int code; public string message; public SkillUpgradeData data; }

    // ---------- 对局 ----------
    [Serializable] public class RunStartRequest { public int stageIndex; }
    [Serializable] public class RunStartData { public string runId; public long serverTime; }
    [Serializable] public class RunStartResponse { public int code; public string message; public RunStartData data; }

    [Serializable] public class RunFinishRequest
    {
        public string runId;
        public int stageIndex;
        public bool victory;
        public float elapsedSeconds;
        public int kills;
        public int collectedGold;   // 局内拾取金币，不含通关奖励
        public bool usedRevive;
        public int clearedWaves;    // 可选：波次制通关波数
    }
    [Serializable] public class RunReward
    {
        public string runId;
        public int stageIndex;
        public bool victory;
        public int elapsedSeconds;
        public int kills;
        public int collectedGold;
        public int clearGold;
        public int totalGold;
        public bool goldCapped;
        public int newlyUnlockedStage;
        public bool doubleGoldAvailable;
    }
    [Serializable] public class RunFinishData { public RunReward reward; public SaveDataDto save; }
    [Serializable] public class RunFinishResponse { public int code; public string message; public RunFinishData data; }

    // ---------- 广告 ----------
    [Serializable] public class AdRewardRequest { public string placement; public string runId; }
    [Serializable] public class AdRewardData { public string placement; public bool granted; public int bonusGold; public SaveDataDto save; }
    [Serializable] public class AdRewardResponse { public int code; public string message; public AdRewardData data; }

    // ---------- 远程配置 ----------
    [Serializable] public class AdUnitDto { public string placement; public string adUnitId; }
    [Serializable] public class RemoteConfigData { public string minClientVersion; public bool adsEnabled; public AdUnitDto[] adUnits; public string notice; }
    [Serializable] public class RemoteConfigResponse { public int code; public string message; public RemoteConfigData data; }

    // ---------- 排行榜 ----------
    [Serializable] public class LeaderboardEntryDto
    {
        public int rank;
        public string nickname;
        public string avatarUrl;
        public int unlockedStage;
        public int totalKills;
        public int bestClearSeconds;
        public bool isMe;
    }
    [Serializable] public class LeaderboardData { public LeaderboardEntryDto[] entries; public int myRank; public LeaderboardEntryDto me; }
    [Serializable] public class LeaderboardResponse { public int code; public string message; public LeaderboardData data; }
}
```

### 最小请求示例

```csharp
using System;
using System.Collections;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

namespace CartoonSurvivor.Net
{
    public static class ApiClient
    {
        public static string BaseUrl = "https://api.example.com";
        public static string Token;

        public static IEnumerator Post<TReq, TRes>(string path, TReq body, Action<TRes> onDone)
        {
            using var req = new UnityWebRequest(BaseUrl + path, UnityWebRequest.kHttpVerbPOST);
            req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(JsonUtility.ToJson(body)));
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            if (!string.IsNullOrEmpty(Token)) req.SetRequestHeader("Authorization", "Bearer " + Token);
            req.timeout = 10;
            yield return req.SendWebRequest();

            // 4xx 也带统一结构的 body，同样解析
            string text = req.downloadHandler != null ? req.downloadHandler.text : null;
            if (string.IsNullOrEmpty(text)) { onDone?.Invoke(default); yield break; }
            onDone?.Invoke(JsonUtility.FromJson<TRes>(text));
        }

        public static IEnumerator Get<TRes>(string path, Action<TRes> onDone)
        {
            using var req = UnityWebRequest.Get(BaseUrl + path);
            if (!string.IsNullOrEmpty(Token)) req.SetRequestHeader("Authorization", "Bearer " + Token);
            req.timeout = 10;
            yield return req.SendWebRequest();
            string text = req.downloadHandler != null ? req.downloadHandler.text : null;
            onDone?.Invoke(string.IsNullOrEmpty(text) ? default : JsonUtility.FromJson<TRes>(text));
        }
    }
}

// 用法：
// StartCoroutine(ApiClient.Post<RunStartRequest, RunStartResponse>("/api/v1/run/start",
//     new RunStartRequest { stageIndex = 1 }, res => { if (res != null && res.code == 0) runId = res.data.runId; }));
```

客户端现有 `SaveData` 没有 `version` 字段。接入时可以在本地另存 `version`，或者给 `SaveData` 加一个 `public int version = 1;`。这一步需要改客户端，本仓库没有改动客户端代码。
