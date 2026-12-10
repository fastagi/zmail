# 邮件待办与提醒（阶段 D · R4 第 3 条）实现方案

状态：待评审。readiness 结论见文末"就绪结论"。
上级需求：[产品需求文档](../PRODUCT_REQUIREMENTS.zh-CN.md) R4"AI 收件、通知和模板接口"，路线图阶段 D。
前置：[AI 分流设计](ai-triage.zh-CN.md)（已上线，默认关闭）、[验证码遮罩](verification-mask.zh-CN.md)、通知 starter。
规范：[业务实现方案标准](../BUSINESS_IMPLEMENTATION_PLAN_STANDARD.md)。

## 1. 概述与范围

**能力与结果。** AI 分流今天只给每封来信一个分类和一句原因，看完就没有下文。本方案让分流结果落地成三样东西：

1. **待办**：合作邀约、审核、续费提醒这类来信生成一条待办，带原因、负责人、期限和原信；同一件事重复来信只有一条待办。
2. **即时提醒**：异常登录、扣款失败这类来信按策略立刻通知相关的人（站内通知，以及本人已配置的飞书机器人）。
3. **提醒历史与静音**：每次提醒发没发、为什么没发都有记录；运营可以静音某个发件人或某类信号。

来源或归属不明确的来信进入"待人工复核"，不自动派给任何人。

**范围内的流程：** 分流结果 → 信号 → 待办（去重）→ 负责人与期限 → 完成/忽略；分流结果 → 提醒 → 投递记录；静音；提醒策略（组织级）。

**非目标：**

- 不做员工开通任务和任务级 Agent 授权（阶段 D 的另一块，另立方案；本方案的待办表为它预留 `task_ref` 以外不做任何事）。
- 不做摘要邮件。"纳入摘要"沿用现有今日汇报接口，本方案只让它读到待办。
- 不自动回复、不自动转发、不代发；模型仍然没有工具。
- 不改 Admin Console。
- 常规通知的自动归档默认关闭，放在第 3 个交付切片，可单独不上线。

**受影响的部署单元：** `api/`（mailbox 模块及其迁移）、`web/`（收件箱与设置）、`contracts/mail/`。

**首发成功信号：** 试点组织一周内，运营通过待办处理了真实事项；同一邀请重复投递产生的待办数为 1；提醒历史里"误报后被静音"的比例可统计。

## 2. 角色与权限入口

| 角色 | 目标 | 入口 | 可读范围 | 可改范围 | 审批边界 | 拒绝行为 |
|---|---|---|---|---|---|---|
| 邮箱读者（对邮箱有 `view`） | 处理与自己有关的待办 | Web 收件箱"待办"视图 | 自己有 `view` 的邮箱的待办 | 完成、忽略、重新打开；把无主待办认领给自己；改期限 | 无 | 无权邮箱的待办一律 `404`，不泄露存在 |
| 邮箱管理者（`manage_members`） | 派发与复核 | Web 收件箱"待办"视图，加"待复核"筛选 | 自己有 `view` 的邮箱的待办 | 读者的全部操作；另可把待办派给该邮箱的任一读者 | 无 | 派给非读者 `422` |
| 组织所有者/管理员 | 定提醒策略、查提醒历史 | 设置 › AI 分流 | 全组织的提醒策略；全组织的投递记录（不含正文） | 提醒策略 | 无 | 成员改策略 `403` |
| 任一成员 | 管自己的静音、看自己的提醒历史 | 设置 › 通知 | 自己的静音与投递记录 | 自己的静音 | 无 | 他人的静音 `404` |
| 分流 worker（系统） | 派生待办、排队提醒 | `mail:triage:work` | 被认领的分流行 | 待办、提醒队列 | 无 | 不适用 |
| 提醒 worker（系统） | 投递提醒 | `mail:alerts:work` | 待投递行 | 投递记录 | 无 | 不适用 |

Agent（API 密钥）不能读写待办和提醒，本期不开放任何密钥路由。

## 3. 端到端流程

### 3.1 来信生成待办

1. 前置：组织与邮箱的分流开关都开着，来信已入分流队列。
2. 分流 worker 调模型，得到 `category`、`reason`、`due_at`，以及新增的 `signal`（见 §5）。服务端校验枚举，非法值记为 `other`。
3. worker 在**同一个事务**里写回分流结果，并按 §5.3 的规则决定：不生成、生成待办、或并入已有待办。
4. 负责人按 §5.4 推导；推导不出就留空并标记待复核。
5. 结果：收件箱"待办"视图出现一条；列表行与阅读栏显示"已生成待办"。
6. 拒绝与恢复：模型失败沿用现有重试；第三次失败时分类为 `review`，生成一条待复核待办（信号 `other`），保证不漏。
7. 审计：待办的每次状态、负责人、期限变更写入 `mail_action_item_events`。

### 3.2 重复来信

同一发件地址、同一信号、同一归一化主题的来信，在已有**未完成**待办时并入它：记一条关联、把 `message_count` 加一、刷新 `last_message_at`，不新建，也不再次提醒负责人。已完成或已忽略的待办不会被并入；之后的来信新建一条。

### 3.3 即时提醒

1. 信号属于组织策略里的"即时"集合（默认 `security_alert`、`billing_failure`）时，worker 在写回分流的同一事务里，为每个接收人插入一行待投递记录。
2. 接收人：待办负责人；没有负责人时为该邮箱的管理者。
3. 提醒 worker 逐行处理：先查静音，再查本人机器人设置的免打扰时段，然后发站内通知，并在本人启用机器人时发飞书卡片。
4. 每行最终状态为 `sent`、`suppressed_muted`、`suppressed_dnd`、`failed` 之一。免打扰压下的提醒不补发，待办本身仍在。
5. 飞书失败按 1、5、30 分钟重试，三次后记 `failed`；站内通知靠幂等键保证不重复。

### 3.4 人工处理

读者把待办标为完成或忽略；可重新打开。管理者改派。任何人改期限。手动改判分流类别时：改成 `fyi` 会忽略由该信派生的唯一未完成待办（仅当该待办只关联这一封信）；改成 `reply` 或 `deadline` 且没有待办时新建一条，信号为 `other`。

```mermaid
sequenceDiagram
  participant W as 分流 worker
  participant T as mail_triage
  participant A as mail_action_items
  participant Q as mail_alert_deliveries
  participant N as 提醒 worker
  participant U as 通知 starter / 飞书
  W->>T: 写回 category/signal（事务内）
  W->>A: 新建或并入待办（同一事务）
  W->>Q: 插入待投递行（同一事务，仅即时信号）
  N->>Q: 认领 pending 行
  N->>U: 站内通知 + 飞书卡片
  N->>Q: 写最终状态
```

## 4. 模块划分

| 模块 | 职责 | 输入 | 输出 | 数据所有权 | 依赖 | 消费方 | 优先级 |
|---|---|---|---|---|---|---|---|
| `mailbox/triage`（已有，扩展） | 分类、信号、在写回时调用待办派生 | 分流队列 | 分流结果、派生调用 | `mail_triage`（唯一写入者） | 模型、遮罩 | 收件箱 | P0 |
| `mailbox/actionitem`（新） | 待办的生命周期、去重、负责人推导 | 派生调用、读者命令 | 待办、事件行 | `mail_action_items`、`mail_action_item_messages`、`mail_action_item_events` | 邮箱权限、线程指派、邮件角色（只读） | Web、今日汇报 | P0 |
| `mailbox/alert`（新） | 提醒策略、静音、投递队列与历史 | 派生调用、成员命令、worker | 投递记录 | `mail_alert_policies`、`mail_alert_mutes`、`mail_alert_deliveries` | 通知 starter、机器人设置（只读）、飞书发送器 | Web | P1 |

各模块的排除项：`triage` 不决定谁被提醒；`actionitem` 不发任何通知；`alert` 不改待办状态。三者同在 mailbox 模块内，共用一个数据库事务是受支持的本地边界。通知 starter 仍是站内通知的唯一写入者，`alert` 只调用它的发布接口。

不变量（由服务层保证，数据库约束兜底）：

- 一个邮箱里，同一去重指纹至多一条未完成待办。
- 待办的负责人必须是该邮箱当前的读者；失去读权限时负责人置空并标记待复核（由交接与成员移除流程调用）。
- 待办的标题与原因只来自遮罩后的内容，长度受限。
- 一封信对同一接收人、同一渠道至多一条投递记录。

## 5. 领域模型与数据（持久化）

### 5.1 词汇

- **信号（signal）**：分流给出的事由类型，与分类相互独立。枚举：`invitation`（合作/注册邀约）、`review_request`（审核）、`renewal`（续费/到期提醒）、`security_alert`（异常登录等）、`billing_failure`（扣款失败）、`routine`（欢迎信、常规通知）、`other`。
- **待办（action item）**：需要某个人处理的一件事，可关联多封来信。
- **提醒（alert）**：就一封信向一个人的一次通知尝试。
- **静音（mute）**：一个成员声明"这类提醒别发给我"。

需在 `CONTEXT.md` 增补这四个词；与"线程指派"区分：指派说的是谁负责这段对话，待办说的是一件有期限的事。

### 5.2 表

迁移 `add_mail_action_items`（切片 1）与 `add_mail_alerts`（切片 2）。时间一律 `timestamptz`，按 UTC 存。

`mail_triage` 加一列：`signal text not null default 'other'`，CHECK 枚举。加默认值列在 PostgreSQL 上只改元数据，无回填。

`mail_action_items`（所有者：actionitem）：

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | bigserial 主键 | |
| `organization_id`、`mailbox_id` | bigint 非空，外键，邮箱级联删除 | |
| `thread_id` | bigint 非空 | 首封来信所在线程 |
| `source_message_id` | bigint 非空，外键 | 首封来信 |
| `signal` | text 非空，CHECK 枚举 | 创建时的快照 |
| `title` | text 非空，至多 160 字符 | 遮罩后的主题 |
| `reason` | text 非空，至多 120 字符 | 分流原因的快照 |
| `sender_address` | text 非空，小写 | |
| `fingerprint` | bytea 非空 | 见 §5.3 |
| `owner_user_id` | bigint 可空 | |
| `needs_review` | boolean 非空，默认 false | |
| `due_at` | timestamptz 可空 | |
| `status` | text 非空，CHECK `open`/`done`/`dismissed` | |
| `message_count` | int 非空，默认 1 | |
| `last_message_at` | timestamptz 非空 | |
| `closed_by`、`closed_at` | 可空 | |
| `version` | int 非空，默认 1 | 乐观锁 |
| `created_at`、`updated_at` | timestamptz 非空 | |

索引：部分唯一索引 `(mailbox_id, fingerprint) WHERE status = 'open'`；`(mailbox_id, status, due_at)`；`(owner_user_id, status)`。

`mail_action_item_messages`：`(action_item_id, message_id)` 主键，`message_id` 唯一（一封信只属于一条待办），级联删除。

`mail_action_item_events`：`id`、`action_item_id`、`kind`（`created`/`merged`/`state_changed`/`owner_changed`/`due_changed`）、`actor_user_id` 可空（系统为空）、`from_value`、`to_value`、`created_at`。只追加。

`mail_alert_policies`（组织一行）：`organization_id` 主键、`immediate_signals text[]`、`archive_routine boolean` 默认 false、`updated_by`、`updated_at`。没有行时读作默认值。

`mail_alert_mutes`：`id`、`organization_id`、`user_id`、`scope`（`sender`/`sender_domain`/`signal`）、`value`、`mailbox_id` 可空、`expires_at` 可空、`created_at`；唯一 `(user_id, scope, value, coalesce(mailbox_id, 0))`。每人至多 200 条。

`mail_alert_deliveries`：`id`、`organization_id`、`message_id`、`action_item_id` 可空、`user_id`、`channel`（`in_app`/`feishu`）、`signal`、`status`（`pending`/`sent`/`suppressed_muted`/`suppressed_dnd`/`failed`）、`attempts`、`next_attempt_at`、`last_error_code`、`created_at`、`updated_at`；唯一 `(message_id, user_id, channel)`；索引 `(status, next_attempt_at) WHERE status = 'pending'`、`(user_id, created_at desc)`。

保留：待办与事件随邮箱删除；投递记录保留 180 天，由提醒 worker 每日清理。回滚：两个迁移的 Down 各自删表删列，无数据回填。无种子数据。

### 5.3 去重指纹

`fingerprint = sha256(signal | sender_address | 归一化主题)`。归一化：去掉开头的回复/转发前缀（`Re:`、`Fwd:`、`回复：`、`转发：`，可重复）、折叠空白、转小写、把连续数字替换为 `#`（同一邀请的重发常只差一个序号）。`other` 信号不参与跨线程去重，改用 `thread_id` 作主题位，避免把不相干的信并在一起。

### 5.4 负责人推导

按顺序取第一个命中的、且当前对该邮箱有 `view` 的人：该线程的指派人 → 邮箱所属邮件角色的负责人 → 个人邮箱的所有者。都没有时留空，`needs_review = true`。

### 5.5 哪些信号生成待办

| 分类 × 信号 | 结果 |
|---|---|
| 任意分类 × `invitation` / `review_request` / `renewal` | 生成待办 |
| 任意分类 × `security_alert` / `billing_failure` | 生成待办，并按策略即时提醒 |
| `review` × 任意信号 | 生成待复核待办 |
| `deadline` × `other` | 生成待办（带期限） |
| `reply` × `other`、`fyi` × `other`、任意 × `routine` | 不生成 |

## 6. 状态机

待办：

| 当前 | 命令/触发 | 守卫 | 下一状态 | 执行者 | 副作用 | 失败 |
|---|---|---|---|---|---|---|
| （无） | 派生 | 无同指纹未完成待办 | `open` | worker | 事件 `created` | 唯一冲突时改走并入 |
| `open` | 派生（同指纹） | — | `open` | worker | `message_count+1`，事件 `merged` | — |
| `open` | 完成 | 调用者有 `view` | `done` | 读者 | 事件 | 版本不符 `409 MAILBOX.ACTION_ITEM_CONFLICT` |
| `open` | 忽略 | 调用者有 `view` | `dismissed` | 读者 | 事件 | 版本不符 `409 MAILBOX.ACTION_ITEM_CONFLICT` |
| `done`/`dismissed` | 重新打开 | 有 `view`；无同指纹未完成待办 | `open` | 读者 | 事件 | 有冲突待办时 `409 MAILBOX.ACTION_ITEM_DUPLICATE` |
| `done`/`dismissed` | 完成/忽略（重复命令） | — | 不变 | 读者 | 无 | 幂等，返回当前值 |

`done` 与 `dismissed` 不是终态，可重新打开。没有超时自动流转：过期的待办仍是 `open`，由视图标红。负责人与期限是独立属性，不进状态机。

投递记录：`pending` →（静音命中）`suppressed_muted`；→（免打扰）`suppressed_dnd`；→（成功）`sent`；→（三次失败）`failed`。四个都是终态，副作用在状态提交之前执行，靠幂等键防重。

## 7. 接口契约

新文件 `contracts/mail/ACTION_ITEMS.md`，在 `contracts/MAILBOXES.md` 的路由总览与错误目录登记。所有响应遵循共享信封，`Cache-Control: private, no-store`。浏览器按 `error_code` 分支。

读接口：

- 列表 `GET /v1/mail-action-items`：查询参数 `status`（默认 `open`）、`owner`（`me`/`unassigned`/`any`，默认 `me`）、`needs_review`、`mailbox_id`、`signal`、`cursor`、`per_page`（默认 20，至多 50）。只返回调用者有 `view` 的邮箱里的待办。排序固定：`due_at` 升序（空值在后）、再 `id` 降序。游标分页。
- 单条 `GET /v1/mail-action-items/:id`：附关联来信的 id、主题（遮罩）、时间，至多 50 封。
- 计数：现有收件箱计数接口加 `action_items { open_mine, open_unassigned, overdue_mine }`。
- 提醒历史 `GET /v1/mail-alert-deliveries`：成员只见自己的；所有者/管理员可加 `scope=organization`。按 `created_at` 降序、`id` 降序，游标分页，至多查 180 天。不含主题与正文，只有信号、邮箱地址、渠道、状态、时间和待办 id。
- 静音列表 `GET /v1/mail-alert-mutes`、提醒策略 `GET /v1/mail-alert-policy`。

写接口（各有一段行为伪代码）：

| 方法 | 路径 | 操作 |
|---|---|---|
| PUT | `/v1/mail-action-items/:id/state` | 完成、忽略、重新打开 |
| PUT | `/v1/mail-action-items/:id/assignment` | 改负责人与期限 |
| POST | `/v1/mail-alert-mutes` | 新增静音 |
| DELETE | `/v1/mail-alert-mutes/:id` | 取消静音 |
| PUT | `/v1/mail-alert-policy` | 替换组织提醒策略 |

错误码（新增）：`MAILBOX.ACTION_ITEM_NOT_FOUND`（404）、`MAILBOX.ACTION_ITEM_CONFLICT`（409，版本不符）、`MAILBOX.ACTION_ITEM_DUPLICATE`（409）、`MAILBOX.ACTION_ITEM_OWNER_INVALID`（422）、`MAILBOX.ALERT_MUTE_LIMIT`（422）、`MAILBOX.ALERT_MUTE_NOT_FOUND`（404）。分流未启用的组织：读接口返回空集，写策略返回已有的 `MAILBOX.TRIAGE_UNAVAILABLE`。

```text
COMMAND SetActionItemState(actor, id, body{status, version})
  BIND    会话成员 actor；路径 id；body
  VALIDATE status ∈ {open, done, dismissed}；version 为正整数；否则 422 COMMON.VALIDATION_FAILED
  AUTHORIZE 取待办所属邮箱；actor 对其无 view → 404 MAILBOX.ACTION_ITEM_NOT_FOUND
  LOAD    待办（FOR UPDATE）
  CHECK   body.version ≠ 待办.version → 409 MAILBOX.ACTION_ITEM_CONFLICT
          status 与当前相同 → RETURN 200 当前待办（幂等，不写事件）
          重新打开且存在同指纹 open 待办 → 409 MAILBOX.ACTION_ITEM_DUPLICATE
  BEGIN TRANSACTION actionitem
    更新 status、closed_by、closed_at、version+1
    追加事件 state_changed(from, to, actor)
  COMMIT
  RETURN 200 ActionItemResponse
```

```text
COMMAND AssignActionItem(actor, id, body{owner_user_id?, due_at?, version})
  BIND    会话成员；路径 id；body（两个字段都必须出现，可为 null）
  VALIDATE due_at 为空或在一年前到五年后之间
  AUTHORIZE 无 view → 404 MAILBOX.ACTION_ITEM_NOT_FOUND
  LOAD    待办（FOR UPDATE）；目标负责人的邮箱权限
  CHECK   版本不符 → 409 MAILBOX.ACTION_ITEM_CONFLICT
          owner 变更且 (新 owner ≠ actor 或 当前已有其他负责人) 且 actor 无 manage_members → 403 PERMISSION.DENIED
          新 owner 非空且对邮箱无 view → 422 MAILBOX.ACTION_ITEM_OWNER_INVALID
  BEGIN TRANSACTION actionitem
    更新 owner_user_id、due_at、needs_review=false（当 owner 非空）、version+1
    按变化追加 owner_changed / due_changed 事件
  COMMIT
  RETURN 200 ActionItemResponse
```

```text
COMMAND CreateAlertMute(actor, body{scope, value, mailbox_id?, expires_at?})
  VALIDATE scope ∈ {sender, sender_domain, signal}；value 按 scope 校验（地址、域名、信号枚举）并转小写
           expires_at 为空或在未来、至多一年
  AUTHORIZE mailbox_id 非空时 actor 须有 view，否则 404 MAILBOX.NOT_FOUND
  CHECK   actor 现有静音数 ≥ 200 → 422 MAILBOX.ALERT_MUTE_LIMIT
  BEGIN TRANSACTION alert
    INSERT ... ON CONFLICT (user_id, scope, value, mailbox) DO UPDATE expires_at
  COMMIT
  RETURN 201 AlertMuteResponse（已存在时 200）
```

```text
COMMAND DeleteAlertMute(actor, id)
  LOAD    静音；不属于 actor → 404 MAILBOX.ALERT_MUTE_NOT_FOUND
  BEGIN TRANSACTION alert
    删除该行
  COMMIT
  RETURN 204
```

```text
COMMAND ReplaceAlertPolicy(actor, body{immediate_signals, archive_routine})
  VALIDATE immediate_signals ⊆ 信号枚举 且不含 routine/other，去重；archive_routine 为布尔
  AUTHORIZE actor 非所有者/管理员 → 403 PERMISSION.DENIED
  CHECK   实例未配置模型 → 409 MAILBOX.TRIAGE_UNAVAILABLE
  BEGIN TRANSACTION alert
    UPSERT mail_alert_policies
    写审计条目 mail.alert_policy.updated（前后值）
  COMMIT
  RETURN 200 AlertPolicyResponse
```

```text
COMMAND DeriveFromTriage(claim, triageResult)            -- 内部，分流 worker 调用
  LOAD    来信、邮箱、组织提醒策略
  DERIVE  signal（非法 → other）；是否生成（§5.5）；fingerprint（§5.3）；owner（§5.4）
          title = 遮罩(主题) 截断 160；reason = 再遮罩(triage.reason) 截断 120
  BEGIN TRANSACTION triage
    SaveTriage(分类、信号)
    需要待办时：
      INSERT 待办 ... ON CONFLICT (mailbox_id, fingerprint) WHERE status='open' DO NOTHING
      插入成功 → 关联来信，事件 created
      冲突     → 关联来信，message_count+1，last_message_at，事件 merged；本次不提醒
    signal ∈ policy.immediate_signals 且为新建时：
      为每个接收人、每个渠道 INSERT 投递行（pending）ON CONFLICT DO NOTHING
    policy.archive_routine 且 signal = routine 时：把来信的 placement 改为 archive（对所有读者生效，可手动移回）
  COMMIT
  RETURN nil
```

```text
COMMAND DispatchAlert(delivery)                          -- 内部，提醒 worker 调用
  LOAD    接收人的静音、机器人设置；来信元数据
  CHECK   接收人已无邮箱 view → 状态 failed，last_error_code = access.revoked
          命中静音 → suppressed_muted；处于免打扰时段 → suppressed_dnd
  POST-COMMIT 之前执行外部调用：
    in_app → 通知 starter Publish(kind mail.alert, 幂等键 mail.alert:消息id:用户id)
    feishu → 发送器 SendCard（标题：信号 + 邮箱地址 + 发件域名；不含正文与验证码）
  BEGIN TRANSACTION alert
    写最终状态；失败且 attempts < 3 → 保持 pending，next_attempt_at 按 1/5/30 分钟
  COMMIT
  RETURN nil
```

## 8. 授权矩阵

| 能力 | 读者 | 邮箱管理者 | 所有者/管理员 | 无关成员 | API 密钥 |
|---|---|---|---|---|---|
| 读待办 | 所在邮箱 | 所在邮箱 | 仅自己有 `view` 的邮箱 | 禁止（404） | 禁止 |
| 完成/忽略/重开 | 所在邮箱 | 所在邮箱 | 同读 | 禁止 | 禁止 |
| 认领无主待办、改期限 | 所在邮箱 | 所在邮箱 | 同读 | 禁止 | 禁止 |
| 改派他人 | 禁止（403） | 所在邮箱 | 仅有 `manage_members` 的邮箱 | 禁止 | 禁止 |
| 读/改提醒策略 | 只读 | 只读 | 全组织 | 只读 | 禁止 |
| 自己的静音与历史 | 自己 | 自己 | 自己 | 自己 | 禁止 |
| 全组织提醒历史 | 禁止 | 禁止 | 全组织（无正文） | 禁止 | 禁止 |

行级约束：所有者/管理员**不因角色**读到没有 `view` 的邮箱的待办，与读信一致（私人邮箱不被越权查看）。全组织提醒历史不含主题，避免借历史窥信。前端路由守卫只是体验，API 为准。

## 9. 跨模块数据流、异步与事件

| 触发 | 源记录 | 生成的记录/动作 | 所有者 | 幂等键 | 失败恢复 |
|---|---|---|---|---|---|
| 分流写回 | `mail_triage` | 待办（新建或并入） | actionitem | `(mailbox_id, fingerprint)` 未完成唯一；`message_id` 在关联表唯一 | 同事务回滚，分流行保持可重试 |
| 分流写回（即时信号，新建） | 待办 | 投递行 | alert | `(message_id, user_id, channel)` | 同事务回滚 |
| 提醒 worker | 投递行 | 站内通知 | 通知 starter | `mail.alert:消息id:用户id` | 重试；重复发布被指纹去重 |
| 提醒 worker | 投递行 | 飞书卡片 | alert | 投递行状态 | 1/5/30 分钟，三次后 `failed`，历史可见 |
| 成员移除/邮箱交接 | 成员关系 | 负责人置空 + 待复核 | actionitem | 待办 id | 交接事务内执行 |
| 手动改判 | `mail_triage` | 忽略或新建待办 | actionitem | `(mailbox_id, fingerprint)` 未完成唯一 | 与改判同事务回滚 |

事务归属：派生与分流写回同属 mailbox 模块的一个事务，由分流仓储的事务入口持有。外部调用（通知、飞书）不在事务内。顺序：同一封信只被分流一次，无乱序问题；重复认领由 `FOR UPDATE SKIP LOCKED` 与唯一键兜住。

定时与异步工作：

- `mail:triage:work`（已有）：不变，只是写回时多做派生。
- `mail:alerts:work`（新命令，挂进 `make dev` 与部署清单）：每 5 秒取至多 50 条 `pending` 且到期的投递行，`FOR UPDATE SKIP LOCKED`；按上表重试；每日 UTC 03:00 删除 180 天前的投递行，每批 1000。失败可见于提醒历史；无手动重放（提醒过时即无意义）。
- 免打扰时段按接收人机器人设置里的时区判断，夏令时由时区库处理。

## 10. 浏览器界面（Web）

- **收件箱 `/console/mailboxes`**（`features/mailbox`）：侧栏"待办"项改为读新计数（现有"待办"是加星视图，改名为"星标"，避免两个待办）。新视图 `view=action-items`：按期限分组（已过期 / 今天 / 本周 / 之后 / 无期限），每行显示标题、原因、负责人、期限、来信数；筛选"我的 / 无主 / 待复核"。行内操作：完成、忽略、认领、改期限。打开一行即在阅读栏打开首封来信，顶部显示待办条。
- **阅读栏**：来信属于某条待办时，在主题下显示一行"待办 · 原因 · 期限 · 负责人"，可直接完成。按懒加载分块引入，遵守路由体积预算。
- **设置 › AI 分流**（所有者/管理员）：即时提醒的信号多选、"常规通知自动归档"开关（切片 3）、组织提醒历史表。
- **设置 › 通知**（每人）：我的静音列表（新增、删除）、我的提醒历史。站内通知卡片上加"不再提醒这个发件人"。
- 状态：加载骨架、空状态（"没有待办"）、`409` 冲突时提示"已被别人更新"并刷新该行、`404` 时移除该行、分流未启用时整个视图不出现。
- 缓存：写操作成功后失效待办列表、计数和该信的线程查询。URL 记录视图与筛选。
- 文案进 `en-US.ts` 与 `zh-Hans.ts`；错误码映射进 `mailbox-error.ts`。键盘：`E` 完成，`#` 忽略，沿用列表导航。
- BFF：沿用现有的受保护会话适配器白名单，新增上述路径。

## 11. 安全、隐私、审计、可观测与运维

- 敏感数据：标题与原因只取遮罩后的文本并再遮罩一次；提醒标题不含主题正文，只有信号、邮箱地址和发件域名；飞书卡片遵守同一规则。投递历史不存主题。
- 提示词注入：信号仍是模型的结构化输出，枚举外一律 `other`；信的内容不能指定负责人、不能触发提醒以外的动作、不能改策略。派生规则全在服务端。
- 枚举风险：无权邮箱的待办一律 404；全组织历史无主题。
- 滥用限制：每人静音 200 条；同一邮箱每小时即时提醒至多 30 条，超出记 `suppressed_dnd` 并在历史标注原因码 `rate.limited`。
- 审计：提醒策略变更写组织审计；待办变更写待办事件表。
- 日志事件（不含主题、正文、地址本地部分）：`mailbox.action_item.derived`（outcome=created/merged/skipped，signal）、`mailbox.alert.dispatched`（channel，status）。
- 指标：待办新建数/并入数、投递各状态计数、`pending` 积压与最老等待时长。积压超过 200 或最老超过 10 分钟告警。
- 关闭与回滚：实例变量 `MAIL_ACTION_ITEMS_ENABLED`（默认 false）关掉派生与全部新路由的写入；关掉后分流行为与今天完全一致。提醒另有 `MAIL_ALERTS_ENABLED`。迁移可 Down。

## 12. 测试与验证

| 关注点 | 证明 |
|---|---|
| 指纹归一化、§5.5 决策表、负责人推导 | 单元测试（表驱动） |
| 重复来信只有一条待办；并入不再提醒 | 服务测试 + 一次性 PostgreSQL（部分唯一索引、并发派生两封同指纹来信） |
| 状态机：重复命令幂等、版本冲突、重开撞重 | 服务测试 |
| 权限：无 view 一律 404；读者不能改派他人；所有者不越权读私人邮箱 | 处理器测试 |
| 派生与分流同事务回滚 | PostgreSQL 测试（注入待办写入失败，分流行仍可重试） |
| 提醒：静音、免打扰、限速、三次失败、失去权限 | worker 测试（假时钟、假发送器） |
| 标题/原因/卡片不含验证码 | 单元测试，断言遮罩 |
| 邮件里的指令不能指定负责人或信号外的动作 | 模型输出校验测试 |
| 迁移 Up/Down 与 golden schema | 迁移测试 |
| 契约 | `contracts/mail/ACTION_ITEMS.md` 守卫 + 路由目录检查 |
| Web：视图、行内操作、冲突与空状态、阅读栏待办条 | Vitest（组件与路由测试） |
| 全流程 | kest：`fake` 模型下，开关 → 两封相同邀请 → 一条待办 → 认领 → 完成；一封扣款失败 → 投递记录 `sent`；静音后再来一封 → `suppressed_muted` |

验证命令：`cd api && go test ./internal/modules/mailbox/...`，`make route-catalog-check`，受影响的 API tier；`cd web && corepack pnpm vitest run` 对应测试、`type-check`、`build`（含路由体积预算）。发布前一次 `make check`。在 `docs/testing/ACCEPTANCE_TEST_PLAN.md` 增补 R4 用例："同一邀请重复投递只生成一条待办"。

## 13. 交付阶段与验收

| 切片 | 结果 | 改动 | 开关 | 验收 | 不含 |
|---|---|---|---|---|---|
| 1 · 待办 | 来信生成待办，去重，Web 可处理 | 迁移 `add_mail_action_items`、`signal` 列、actionitem、契约、收件箱视图与阅读栏待办条 | `MAIL_ACTION_ITEMS_ENABLED` | kest 前半段；R4 验收"重复邀请一条待办" | 提醒、静音、归档 |
| 2 · 提醒与历史 | 即时提醒、静音、历史、策略 | 迁移 `add_mail_alerts`、alert、`mail:alerts:work`、设置页 | `MAIL_ALERTS_ENABLED` | kest 后半段；历史里可见每次投递的去向 | 归档 |
| 3 · 常规通知归档与汇报 | `routine` 可自动归档；今日汇报读待办 | 策略字段生效、汇报接口加待办段 | 策略默认 false | 开启后 `routine` 来信不在收件箱、仍可在归档找到 | 摘要邮件 |

关键路径是切片 1；切片 2 依赖 1 的待办表；切片 3 可与 2 并行。每个切片默认关闭，部署本身不改变行为。规模假设：切片 1 约为 AI 分流原始切片的工作量（一张主表、五条路由、一个视图），风险在去重规则的误并与漏并，靠试点一周的真实来信校正（阶段 D 的放行条件）。

## 14. 待决事项（Open Decisions）

对切片 1 无阻塞。下列为已记录的假设，各有负责人与兜底：

| 事项 | 当前假设 | 决定人 / 期限 | 兜底 |
|---|---|---|---|
| 哪些信号即时提醒 | `security_alert`、`billing_failure` | 产品，切片 2 开工前 | 策略可在界面改，默认值只是起点 |
| 常规通知是否自动归档 | 默认关 | 产品，切片 3 开工前 | 开关在组织策略，随时可关 |
| 所有者/管理员能否读全部待办 | 不能，跟随邮箱 `view` | 产品，切片 1 评审 | 放宽只需改一处授权，不改数据 |
| 侧栏现有"待办"（星标视图）改名 | 改为"星标" | 产品，切片 1 评审 | 纯文案 |
| 去重是否把连续数字归一 | 归一 | 试点一周后复核 | 指纹规则带版本前缀，可改而不动旧数据 |

## 15. 就绪结论

- 产品与领域：结果、范围、非目标、角色明确；流程含拒绝、重试与恢复；待办与投递的状态机完整，负责人/期限与状态独立建模。
- 归属与架构：每张表一个写入模块；部署单元只经契约通信；事务不跨运行时边界。
- 数据与契约：表、约束、索引、迁移与回滚已定；契约文件已指定；分页、排序、上限、错误码已定；每个写操作有幂等或版本规则。
- 副作用与运维：派生记录各有单一触发与幂等键；定时工作有执行者与失败可见性；有关闭开关。
- 交付与证明：切片按依赖排序，各有验收；关键不变量对应具体测试；PostgreSQL 行为由 PostgreSQL 证明。

readiness: READY WITH RECORDED ASSUMPTIONS
