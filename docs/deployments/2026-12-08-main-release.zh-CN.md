# 2026-12-08 生产发布记录（zmail.im）

本文只收录这次整体发布；完整部署日志留在运维主机侧的本地记录中，不入库。

## 2026-12-08 · main 整体发布 7ab3bd6e4e1f（API + 全部 worker + Web）

- 来源：`main` 9915091a 之上的发布分支 `release/main-20261208`，镜像 `zmail-api:7ab3bd6e4e1f`、`zmail-web:7ab3bd6e4e1f`
  （构建参数同 build-5ecdae05d81b.sh）。之后的 de9f5155（CI 检查脚本）和 dd8ab14c（Web 测试）不影响镜像。
- 发布前修复：Web 首屏超预算（mailboxService 不再聚合 campaign 服务，1,149,247 / 1,150,000）；verify-compose 注册
  需邮箱验证码导致 400；webhook 目录检查接受 `email.*`；ZMAIL-13 配额测试写死日期；starter catalog 重新生成；7 个 Web 测试随阅读区改动更新。
- 流程：部署锁 → backup.py（zmail-20261208T213912Z）→ rehearse.sh（一次性 PG18）：9 个迁移 145 ms，新旧 API 都 ready=200，REHEARSAL-OK
  → compose.before-7ab3bd6e4e1f.yaml → `docker compose run --rm migrate`（9 个迁移，360 ms）→ api、mail-gateway、4 个 worker 切新镜像
  （worker 第一次只 Created 未启动，API 健康后再 `up -d --no-deps` 启动，停顿约 20 秒）→ web 切新镜像。
- 迁移：backup_runs、mail_bot_settings、mail_domain own_dns、组织 outbound_provider_policy（默认 cloudflare）、whatsapp webhook 加密、
  outbound message provider、public mailbox freeze、mail recipient_count、outbound provider rotation。新增环境变量全部默认关闭，未改 .env。
- 冒烟：api、web healthy；/health/ready、/login、/console/mailboxes 200；未登录 /v1/inbox-messages 401；7 个容器全部运行，切换后 4 分钟日志 error/panic 为 0；部署锁已释放。
- 回滚：`cp compose.before-7ab3bd6e4e1f.yaml compose.yaml && docker compose up -d --no-deps api mail-gateway webhook-worker broadcast-worker notification-worker external-mail-worker web`
  （旧镜像 zmail-api:5ecdae05d81b、zmail-web:52fc104d0ae2 保留；演练已证明旧 API 可在新库结构上运行，无需回滚数据库）。
