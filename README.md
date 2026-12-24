# CartoonSurvivorServer

《都市割草大作战》微信小游戏后端。单进程 Node.js 服务，SQLite 单文件存储，1 核 2G 云服务器即可运行。

- 技术栈：Node.js 22 + TypeScript + Fastify 5 + better-sqlite3 + Zod + JWT
- 功能：微信登录、云存档、天赋升级、对局开局/结算防刷、激励视频奖励校验与日志、远程配置、排行榜
- 接口文档与 Unity C# DTO：见 [API_CONTRACT.md](./API_CONTRACT.md)

## 设计说明

### 模块

```
src/
  server.ts                 入口：读取 .env、启动监听、优雅退出
  app.ts                    组装 Fastify：CORS、限流、统一错误处理、路由
  config.ts                 环境变量校验（Zod），生产环境安全检查
  errors.ts                 错误码与统一响应 { code, message, data }
  domain/gameRules.ts       与客户端一致的天赋、关卡、广告位、反作弊参数
  http/                     路由、JWT、请求 Schema
  services/gameService.ts   业务逻辑（所有写操作都在事务内）
  services/wxAuth.ts        jscode2session / 本地 Mock 登录
  repositories/             Repository 接口 + SQLite 实现 + 建表 SQL
tests/api.test.ts           集成测试（Vitest + Supertest）
```

### 表结构

| 表 | 主要字段 | 说明 |
|---|---|---|
| `users` | id, openid(UNIQUE), nickname, avatar_url, created_at, last_login_at | openid 只存不返回；不保存 session_key |
| `saves` | user_id(PK), unlocked_stage, gold, talent_attack, talent_max_hp, talent_move_speed, talent_gold_gain, version | 权威存档，CHECK 约束兜底范围；version 用作乐观锁 |
| `player_stats` | user_id(PK), total_kills, total_runs, best_clear_stage, best_clear_seconds | 排行榜数据 |
| `runs` | id(UUID), user_id, stage_index, started_at, finished_at, victory, elapsed_seconds, kills, collected_gold, clear_gold, total_gold, revive_used, double_claimed, flags | 对局记录；`finished_at IS NULL` 时才能结算，复活和双倍各一个标记位 |
| `ad_logs` | user_id, placement, run_id, granted, reason, bonus_gold, created_at | 每次广告奖励请求（成功和失败都记），失败时 reason 为错误码 |

所有时间戳为毫秒。天赋用 4 个独立列，方便以后迁到 PostgreSQL/MySQL。

### 防刷规则

- 结算只认服务端发放的 `runId`，每个 runId 只能结算一次。用条件更新 `WHERE finished_at IS NULL` 加事务保证
- 客户端上报的耗时不能超过服务端开局至今的秒数 + 15 秒。胜利耗时不能低于目标时长的 60%
- 局内金币按"耗时 × 每秒上限 × GoldGain 加成 + 30"封顶，击杀按每秒 25 个封顶。超出部分截断并在 `runs.flags` 里记录，不直接拒绝，避免误伤正常玩家
- 通关奖励和关卡解锁只由服务端计算
- 双倍金币、复活按 runId 各限 1 次
- 离线同步：要求 version 一致，每次最多跨 1 关，金币加天赋花费的总量一次最多增加 `SYNC_MAX_GOLD_GAIN`

已知限制：微信激励视频没有服务端回调，`/ad/reward` 无法证明广告真的播完。服务端只能保证每局只发一次奖励，并留下日志供事后排查。

## 本地启动

需要 Node.js 20.12 以上（推荐 22 LTS）。项目 `.npmrc` 使用 npmmirror 镜像，海外服务器可以删除该文件。

```bash
cd CartoonSurvivorServer
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
npm run dev                 # 默认 http://localhost:3000，DEV_MOCK_LOGIN=true
npm test                    # 类型检查 + 集成测试
```

如果 `better-sqlite3` 下载预编译包很慢，可以在安装前设置镜像：

```bash
# bash
export npm_config_better_sqlite3_binary_host=https://registry.npmmirror.com/-/binary/better-sqlite3
# PowerShell
$env:npm_config_better_sqlite3_binary_host = "https://registry.npmmirror.com/-/binary/better-sqlite3"
```

快速自测：

```bash
curl -X POST http://localhost:3000/api/v1/auth/wx-login -H "Content-Type: application/json" -d "{\"code\":\"test-user-1\"}"
curl http://localhost:3000/api/v1/save -H "Authorization: Bearer <上一步返回的 token>"
```

Mock 模式下同一个 `code` 永远对应同一个测试账号，可以用不同 code 模拟多个玩家。

## 环境变量

完整列表见 `.env.example`。生产环境（`NODE_ENV=production`）启动时会强制检查：

- `JWT_SECRET` 必填，长度至少 32。可以用 `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"` 生成
- `WX_APP_ID`、`WX_APP_SECRET` 必填
- 不允许 `DEV_MOCK_LOGIN=true`

日志不会输出 `WX_APP_SECRET`、请求头 `Authorization` 和请求体。

## 部署

### Docker（轻量云服务器）

```bash
npm install                 # 生成 package-lock.json（Dockerfile 使用 npm ci）
docker build -t cartoon-survivor-server .
docker run -d --name cs-server --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v /srv/cartoon-survivor/data:/app/data \
  -e JWT_SECRET=... -e WX_APP_ID=... -e WX_APP_SECRET=... \
  -e TRUST_PROXY=true \
  cartoon-survivor-server
```

前面放 Nginx 负责 HTTPS：

```nginx
server {
    listen 443 ssl http2;
    server_name api.example.com;
    ssl_certificate     /etc/nginx/cert/api.example.com.pem;
    ssl_certificate_key /etc/nginx/cert/api.example.com.key;
    ssl_protocols TLSv1.2 TLSv1.3;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 微信云托管

1. 新建服务，用本仓库的 Dockerfile 构建，容器端口填 `3000`
2. 在服务设置里配置环境变量（同上），并设置 `TRUST_PROXY=true`
3. 把 `/app/data` 挂载到持久化存储。SQLite 只能单实例运行，实例数的最小值和最大值都设为 1
4. 云托管自带 HTTPS 域名；需要自定义域名时在云托管控制台绑定

### 备份

数据都在 `DB_PATH` 指向的文件里（WAL 模式下还有 `-wal`、`-shm` 文件）。在线备份推荐：

```bash
sqlite3 /srv/cartoon-survivor/data/game.db "VACUUM INTO '/srv/backup/game-$(date +%F).db'"
```

## 微信小游戏 request 合法域名

小游戏正式版只能请求后台登记过的 HTTPS 域名：

1. 登录 [mp.weixin.qq.com](https://mp.weixin.qq.com)，进入"开发管理 → 开发设置 → 服务器域名"，在 **request 合法域名** 中添加 `https://api.example.com`
2. 域名要求：
   - 必须是 HTTPS，证书有效且受信任，支持 TLS 1.2 及以上
   - 不能使用 IP 或 localhost，不能带端口（只能用默认的 443）
   - 域名需完成 ICP 备案（使用微信云托管默认域名时无需自备）
   - 每月修改次数有限，建议一次配好
3. 开发阶段可以在微信开发者工具里勾选"不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书"，直接请求 `http://局域网IP:3000`。真机预览需要打开调试模式
4. 团结引擎/Unity 转微信小游戏后，`UnityWebRequest` 会走 `wx.request`，同样受合法域名限制。`wx.request` 不受浏览器 CORS 约束，所以 `CORS_ORIGINS` 留空即可

## 广告数据统计

```sql
-- 最近 7 天每天各广告位成功次数、观看人数、人均次数
SELECT date(created_at / 1000, 'unixepoch', '+8 hours') AS day,
       placement,
       COUNT(*) AS views,
       COUNT(DISTINCT user_id) AS users,
       ROUND(COUNT(*) * 1.0 / COUNT(DISTINCT user_id), 2) AS per_user
FROM ad_logs
WHERE granted = 1 AND created_at >= (strftime('%s', 'now') - 7 * 86400) * 1000
GROUP BY day, placement
ORDER BY day DESC, placement;
```

收入估算：`预估收入 = 成功次数 / 1000 × eCPM`，eCPM 取流量主后台的数值。

## 切换 PostgreSQL / MySQL

业务逻辑只依赖 `src/repositories/types.ts` 中的 `GameRepository` 接口。迁移时新增一个实现类，在 `buildApp({ repo })` 里传入即可。当前接口是同步的（better-sqlite3 的特点）。PG/MySQL 驱动是异步的，需要把接口和 `GameService` 一起改成 `async`，事务换成驱动提供的事务。
