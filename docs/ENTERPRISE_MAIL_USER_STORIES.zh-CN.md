# 企业邮箱用户故事与差距评估（对标 Google Workspace）

2026-12-31 · 代码基线 `e472d66c` · 草案，待评审

## 结论

**Zmail 现在还不能作为一家公司的唯一邮箱，去替换 Google Workspace。** 它适合作为团队处理客户邮件的工具，与现有企业邮箱并用。

26 条用户故事中，9 条满足，9 条部分满足，8 条不满足。

- **已经够用**：域名接入、日常收发、共享邮箱权限、会话指派、群发、发信 API、AI 助手授权。
- **一上线就会被投诉**：超过 5 MiB 的来信直接退回；手机和 Outlook 里删不掉邮件；没有垃圾邮件过滤；没有地址别名。
- **过不了企业 IT 审查**：不能强制两步验证，没有 SAML/OIDC 单点登录，没有数据保留与导出。

本文只比较邮箱及其管理能力，不比较 Drive、Docs、Meet。

## 判定口径

- **满足**：故事的验收条件都有实现。
- **部分**：主流程能走，但有一条验收条件做不到。
- **不满足**：没有实现，或限制低到无法正常使用。

判定依据是契约和代码，没有逐条做端到端实测。2026-12-31 在本地实际走过的只有登录、领取地址、收信和阅读会话。

## 一、企业 IT 管理员

| 编号 | 用户故事 | 验收条件 | Zmail 现状 | Google Workspace | 判定 |
|---|---|---|---|---|---|
| A1 | 我想接入公司域名，让员工用公司地址收发信 | 有逐条 DNS 指引和自动检查；切换收信前需确认 | 有接入向导、各 DNS 服务商说明，并保存旧 MX | 支持 | 满足 |
| A2 | 我想一次给 200 人开通邮箱 | 一次导入；逐行看到结果；不受数量限制 | 每次最多导入 500 行，有预检和欢迎信。每个组织的邮箱数默认上限 50，生产环境 11 月调到 200 | Business 版 1–300 人 [1] | 部分 |
| A3 | 我想让 `sales@`、`zhang.san@` 都进同一个人的邮箱 | 一个邮箱可挂多个地址，并能用别名发信 | 没有别名和 catch-all，只能另建邮箱 | 每人最多 30 个免费别名 [2]，支持 catch-all [3] | 不满足 |
| A4 | 我想把旧邮箱的历史邮件搬过来 | 管理员批量导入；历史邮件进入新邮箱 | 可连接旧 IMAP、Gmail、Outlook 账号并回溯同步，但邮件留在单独的“已连接”邮箱里，不会并入新邮箱 | 管理员可从 IMAP、Exchange Online 等批量导入 [4] | 部分 |
| A5 | 员工离职当天，我想收回权限，让同事接手并能查历史 | 立即失去访问；新邮件有人接；历史可按授权查阅 | 前两条满足。离职前的邮件会被封存，接手人和管理员都看不到，只能永久删除 | 可把数据转给他人，或停用、归档账号 [5] | 部分 |
| A6 | 我想要求全员开启两步验证 | 管理员可强制；能看到谁没开 | 员工可自行开启验证器 App 和恢复码；组织不能强制 | 可强制，并可限定验证方式 [6] | 部分 |
| A7 | 我想让员工用公司统一身份登录 | 支持 SAML 或 OIDC；离职后随身份系统停用 | 只有“使用 Google 登录” | 支持第三方身份提供商，SAML 和 OIDC 均可 [7] | 不满足 |
| A8 | 我想查谁改了权限、谁接手了邮箱 | 管理员在控制台查询全组织操作记录 | 操作有记录，邮箱有访问历史；组织管理员没有统一的查询页面 | 有管理员日志和 Gmail 日志 [1] | 部分 |
| A9 | 法务要求邮件保留 5 年，并能导出某人的邮件 | 设置保留期；用户删除后仍可查；可搜索并导出 | 没有。邮件永久删除后，应用内无法找回 | Vault 提供，Business Plus 起包含，Starter 和 Standard 没有 [1] | 不满足 |
| A10 | 我不想让员工看到钓鱼和病毒邮件 | 自动识别并隔离；显示发件人验证结果；附件扫描 | Zmail 没有垃圾邮件箱，不展示来信的 SPF/DKIM/DMARC 结果，附件不扫描病毒 | 各 Business 版都有垃圾邮件、钓鱼和恶意软件防护 [1] | 不满足 |
| A11 | 账号疑似被盗，我想马上停用，查清后恢复 | 组织管理员可停用和恢复；数据不变 | 停用账号只有平台运营方能做；组织管理员只能移除成员。交接前成员重新加入，邮箱可恢复 | 管理员可停用账号 [5] | 部分 |

## 二、普通员工

| 编号 | 用户故事 | 验收条件 | Zmail 现状 | Google Workspace | 判定 |
|---|---|---|---|---|---|
| E1 | 我想每天在网页上收信、回信、搜索 | 会话合并；未读、星标、标签、搜索可用 | 都有，另有命令面板和快捷键。`from:`、`subject:` 只当关键词搜，不限定字段 | 支持 | 满足 |
| E2 | 我想收发 20 MB 的合同和设计稿 | 可收发 25 MB 附件；收不了时有替代方式 | 发送附件合计 4 MiB。来信整封超过 5 MiB 会退回，收件人不会知道 | Business 版发送 25 MB [8]，接收 50 MB [9] | 不满足 |
| E3 | 我想在手机和 Outlook 里处理邮件 | 收、发、标已读、删除、归档都同步 | 可收、发、标已读和星标。删除、移动、归档都会被拒绝 | 支持 | 部分 |
| E4 | 我想晚上写好、早上再发，发错能撤回 | 定时发送、撤回、稍后提醒、签名 | 新邮件都有；回复和转发会立即发出，没有撤回时间 | 支持 | 部分 |
| E5 | 我休假时想自动回复，并把账单自动归类 | 外出回复；收信规则；自动转发 | 三项都没有。AI 分拣不能替代固定规则 | 支持 | 不满足 |
| E6 | 收到会议邀请，我想直接接受并进日历 | 识别邀请；接受或拒绝；日历同步 | 只识别会议信息和链接，没有日历 | 包含 Google 日历 | 不满足 |
| E7 | 我想正常发信，不受同事用量影响 | 按人计算额度 | 整个组织共用，默认每 24 小时 200 个收件人次。平台运营方可按组织调高 | 每人每天 2,000 封 [8] | 部分 |
| E8 | 我想密送给主管 | 写信时可填密送 | 网页和邮件客户端都可以，草稿会保留密送；只有发信人能看到密送对象 | 支持 | 满足 |

## 三、客服与业务团队

| 编号 | 用户故事 | 验收条件 | Zmail 现状 | Google Workspace | 判定 |
|---|---|---|---|---|---|
| T1 | 我想让 5 个人一起处理 `support@`，权限各不相同 | 查看、发送、管理分开授权 | 有三级权限；管理员未经授权也读不到正文 | 用 Google 群组的协作收件箱实现 [10] | 满足 |
| T2 | 我想把一封信派给同事并写备注 | 有负责人；内部备注客户看不到 | 都有 | 可认领、指派、标记完成 [10] | 满足 |
| T3 | 我不想和同事同时回复一个客户 | 提示谁正在回复；可自动分配 | 都没有 | 未查证 | 不满足 |
| T4 | 我想快速看懂长邮件和外文邮件 | 摘要、翻译、改写 | 都有，需配置 AI 服务并开启组织开关 | 各版本能力不同，未逐项比较 | 满足 |

## 四、运营与开发者

| 编号 | 用户故事 | 验收条件 | Zmail 现状 | Google Workspace | 判定 |
|---|---|---|---|---|---|
| B1 | 我想给客户名单群发活动通知 | 导入名单、退订、分批、退信自动暂停 | 都有 | Business Standard 起有邮件合并 [1]，每天 1,500 个收件人 [8] | 满足 |
| B2 | 我想让应用发验证码，客户回信有人处理 | API、模板、投递事件、回信进共享邮箱 | 都有 | 有 Gmail API，不是专门的事务邮件服务 | 满足 |
| B3 | 我想让 AI 只读指定邮箱，并能随时撤权 | 按邮箱授权、有期限、可撤销、有记录 | 都有 | 未逐项比较 | 满足 |

## 五、补齐顺序

### P0：能让一家 20–50 人的公司日常使用

1. **大附件（E2）**：收信提高到至少 25 MB，附件改存对象存储。先查清 Cloudflare 收信和各发信厂商的大小上限。
2. **客户端删除、归档、移动（E3）**：补齐 IMAP 写操作，与网页状态一致。
3. **垃圾邮件与钓鱼（A10）**：先显示发件人验证结果，增加垃圾邮件箱，再接入成熟的过滤引擎，不自研。
4. **别名（A3）**：一个邮箱多个地址，可选用哪个地址发信。
5. **外出回复和收信规则（E5）**，以及 **回复和转发的撤回（E4）**。

### P1：能通过企业 IT 审查

1. 强制两步验证、组织管理员停用账号（A6、A11）。
2. 组织审计页面（A8）。
3. 历史邮件导入新邮箱（A4）。
4. 离职历史的受控查阅（A5），需要双人审批或留痕，以免破坏现有隐私承诺。
5. SAML/OIDC 登录（A7）。

### P2：按客户需求再做

- 保留、搜索与导出（A9）：受监管行业会要求。Google 也只放在较高版本。
- 日历（E6）：先支持接受或拒绝邀请，不自建完整日历。
- 同事正在回复提示、自动分配（T3）：如果主打团队协作，应提前到 P0。

## 六、需要拍板的产品定位

> 2026-12-31 更新：产品方向已定为独立部署、逐步覆盖 Workspace 的功能。以下选项是定方向之前写的，仅供参考。

| 选择 | 意味着什么 | 先做什么 |
|---|---|---|
| **A. 与 Workspace 并用（推荐）** | 员工邮箱留在 Google 或微软，Zmail 负责 `support@`、`sales@` 等团队邮箱和业务发信 | T3、E2、A3、A10 |
| **B. 替换 Workspace** | 与 Google 正面竞争，P0 和 P1 都是入场条件，之后还会被要求日历和网盘 | 全部 P0，再做 P1 |

推荐 A。Zmail 领先的地方集中在团队协作、群发和 API，这也符合产品策略文档选定的首批用户。Google 的 Business Starter 按年付是每人每月 7 美元 [11]，还带日历、网盘和会议，单靠邮箱功能很难说服客户更换。

## 依据

**Zmail**

- 收发、权限、离职交接、附件：[contracts/mail/INBOX.md](../contracts/mail/INBOX.md)
- 客户端、名册导入：[contracts/mail/GATEWAY.md](../contracts/mail/GATEWAY.md)
- 外部账号：[contracts/mail/EXTERNAL_MAIL.md](../contracts/mail/EXTERNAL_MAIL.md)
- 投递与入站上限：[contracts/mail/DELIVERY.md](../contracts/mail/DELIVERY.md)
- 登录与两步验证：[contracts/AUTHENTICATION.md](../contracts/AUTHENTICATION.md)
- 审计边界：[contracts/AUDIT.md](../contracts/AUDIT.md)

“没有”指在契约和 API、Web 代码中按关键词检索未找到。

**Google（2026-12-31 通过搜索摘要查阅，未逐页打开原文，对外引用前需复核）**

1. [Compare Business editions](https://knowledge.workspace.google.com/admin/getting-started/editions/compare-business-editions)
2. [Add or delete an email alias](https://support.google.com/a/answer/33327?hl=en)
3. [Catch-all mailbox](https://knowledge.workspace.google.com/admin/gmail/advanced/get-misaddressed-email-in-a-catch-all-mailbox)
4. [About the data import tool](https://knowledge.workspace.google.com/admin/migrate/about-the-data-import-tool)
5. [Preserve former employee data](https://knowledge.workspace.google.com/admin/getting-started/options-to-preserve-former-employee-data)
6. [Deploy 2-Step Verification](https://support.google.com/a/answer/9176657?hl=en)
7. [About SSO](https://knowledge.workspace.google.com/admin/apps/about-sso)
8. [Gmail sending limits](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace)
9. [Gmail receiving limits](https://knowledge.workspace.google.com/admin/gmail/gmail-receiving-limits-in-google-workspace)
10. [Use a group as a Collaborative Inbox](https://support.google.com/a/users/answer/167430?hl=en)
11. [Google Workspace pricing](https://workspace.google.com/pricing)

没有编号的“支持”是常识判断，未单独查证。
