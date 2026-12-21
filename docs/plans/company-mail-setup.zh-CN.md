# 公司邮箱开通向导

readiness: READY WITH RECORDED ASSUMPTIONS

日期：2026-12-20。本文只是方案，没有改任何代码。代码引用以分支 `feat/personal-and-team-spaces`（HEAD `80b13c74` 加当时未提交的改动）为准。

前作：[企业开通体验打磨](enterprise-onboarding-polish.zh-CN.md)（首页清单已上线）、[自带 DNS 决策](../../api/docs/adr/0016-own-dns-domain-onboarding.md)、[名单导入](roster-import.zh-CN.md)、[共享外部邮箱](shared-connected-mailboxes.plan.md)。本文不涉及邮件模板库和开源定位，它们有各自的方案。

## 1. 概述与范围

### 1.1 结论

做**一个向导**，把现在散在 5 个页面上的事串成一条线：域名 → DNS → 邮箱 → 同事 → 切换收信 → 收发一封真邮件。三个关键决定：

1. **域名正在别处收信时，永远先“只发信”连接，把邮箱全部建好，最后单独一步切换收信。** 今天的接口已经支持这个顺序，只是界面没有引导。直接选“收发信”有丢信风险：域名没验证就不能建邮箱，而验证又要求先改 MX，中间到达的信没有邮箱可收。
2. **等 DNS 的时候就给价值。** 老板把现在的 `support@公司域名` 用应用专用密码接进来，同事当场就能一起看、一起回，一条 DNS 都不用改。API 已支持，Web 没有接。
3. **DNS 这一步可以交给别人。** 第一阶段是可复制、可转发的说明；第二阶段是免登录的只读链接。

### 1.2 先修一个阻断问题

**用自带 DNS（`external_dns_ses`）连接域名，Web 现在会报错。** API 返回的记录里有 `purpose: "verification"`，而 Web 的严格校验只接受 `receiving`、`sending`、`dmarc`（[domain-schemas.ts:60](../../web/src/features/mailbox/schema-modules/domain-schemas.ts)），整个响应因此被拒绝。结果是服务端已连接成功，用户却看到失败，之后域名列表也打不开。

- 证据：我在仓库外单独运行这个 schema，`sending` 通过，`verification` 报 `invalid_union`。
- 没有验证的：没有在运行中的实例上复现。
- [own-dns-domain-ui.test.tsx](../../web/src/test/own-dns-domain-ui.test.tsx) 没有覆盖真实响应，所以没有发现。

这是第 0 个切片，不依赖向导，应该最先发布。

### 1.3 目标与非目标

| 目标 | 非目标（第一阶段） |
|---|---|
| 不懂 DNS 的老板能自己走完，或者把 DNS 交出去 | 自动写入 DNS（Domain Connect、云厂商 OAuth） |
| 已有邮箱的公司切换时不丢信 | 一次性搬走全部历史邮件 |
| 等待期间团队已经在 Zmail 里处理真实邮件 | 替用户选择或购买域名 |
| 中途离开，换设备、换管理员都能接着做 | 改变实例运营者启用哪种域名模式的方式 |

### 1.4 已确认的需求与假设

需求：大幅简化公司邮箱开通；让公司尽快看到 Zmail 的价值；Zmail 开源、可自托管，所以不能依赖某个收费的 DNS 服务。

假设：

- A1：实例至少启用一种自有域名模式。没有启用时向导不出现，保持现状。
- A2：实例同时启用 Cloudflare 和自带 DNS 时，API 默认使用 Cloudflare，公开接口不能指定模式。第一阶段不改。
- A3：“等待期先接入旧邮箱”依赖实例配置 `EXTERNAL_MAIL_PROVIDERS` 并运行同步 worker。没有时隐藏该入口，向导其余部分照常。

## 2. 现状：从注册到第一封真实收发

以下按代码走读计数，没有做真人可用性测试。“步”指用户必须完成的一个动作或页面。

### 2.1 域名正在别处收信、由 Zmail 托管到 Cloudflare

| # | 用户要做的 | 卡点 | 位置 |
|---|---|---|---|
| 1–2 | 填邮箱收验证码；填验证码、姓名、密码 | 等一封验证码 | `web/src/features/auth/components/register-form.tsx:152` |
| 3–4 | 选“团队”；起团队名 | | `web/src/features/organization/components/first-run.tsx:26` |
| 5 | 在首页清单点“连接域名”，跳到域名页 | 清单每步都跳走，做完要自己回来 | `web/src/features/mailbox/components/onboarding-checklist.tsx` |
| 6 | 输入域名，点“连接” | | `web/src/features/mailbox/components/domains/connect-domain-form.tsx` |
| 7 | **再点一次“连接”** | 发现别处的 MX 后表单悄悄改成“只发信”，只给一行弱提示，看起来像没反应 | `web/src/features/mailbox/components/domains/use-connect-domain-form.ts:115` |
| 8 | 去注册商改 DNS 服务器 | **整个域名的解析都会搬走**；漏了记录，网站会打不开 | `web/src/features/mailbox/components/mail-zone-nameservers.tsx:158` |
| 等待 1 | 等 DNS 服务器生效 | 时长由注册商决定；后台每 10 分钟查一次，好了也没有邮件或站内通知 | `web/src/features/mailbox/hooks/use-domain-ready-notices.ts:23` |
| 等待 2 | 系统写记录并验证，约 1 分钟 | | `web/src/features/mailbox/hooks/use-mail-domains.ts:40` |
| 9 | 去邮箱页建邮箱 | 没有提醒“先建好全部邮箱再切换” | `web/src/features/mailbox/components/create-mailbox-form.tsx` |
| 10–11 | 去成员页邀请同事或导入名单 | 直接粘贴一列邮箱会报“缺少列”，必须有表头；入口与域名无关 | `web/src/features/mailbox/utils/roster-csv.ts:33` |
| 12 | 回域名页，启用收信并确认 | | `web/src/features/mailbox/components/domains/domain-dialogs.tsx` |
| 13 | **去 DNS 页手动删掉旧 MX** | 不删就一直是“冲突”，错误码 `domain.routing_refused` | `web/src/features/mailbox/components/mail-dns-records.tsx` |
| 14 | 再回域名页，重新设置 | 删除到重设之间没有可用的 MX | `web/src/features/mailbox/components/domains/domain-card.tsx` |
| 等待 3 | 等旧 MX 缓存过期 | 界面没有说期间的信会到旧邮箱 | |
| 15 | 用别的邮箱发一封测试信 | 只有一段静态文字，系统既不发也不检测 | `web/src/features/mailbox/components/mail-domain-test-checklist.tsx` |
| 16 | 打开收件箱，回复 | | |

合计 **16 步、3 次外部等待、至少 5 个容易放弃的地方**（第 7、8、10、13 步和等待 1）。

### 2.2 其他情况

| 情况 | 差别 |
|---|---|
| 新域名、托管到 Cloudflare | 少第 7、12、13、14 步，约 12 步、2 次等待。改 DNS 服务器的风险仍在 |
| 自带 DNS | 不改 DNS 服务器，但要手动加 **9 条记录**（只发信 8 条）。当前先被 1.2 的问题挡住；修好后，等待验证时页面也不会自动刷新 |
| 用自己的 Cloudflare 账号 | 还要建 API 令牌、选区域、部署 Worker。不适合不懂技术的老板 |

### 2.3 另外四个会误导人的地方

1. **“先用共享域名”对团队是死路。** 启用自有域名或在生产环境时，团队邮箱不能建在共享域名上，只能个人认领（`api/internal/modules/mailbox/access_service.go`）。清单文案却暗示可以先用。
2. **DNS 商识别了却没告诉用户。** API 内部已经有 DNS 商、现有 SPF 和 CNAME 冲突（`api/internal/domain/mail_domain_port.go:34`），但响应类型没有输出（`api/internal/modules/maildomain/dto.go:21`）。
3. **识别名单不全。** 华为云的 `huaweicloud-dns.*`、DNSPod 的 `dnsv2.com` 到 `dnsv5.com` 都认不出（`api/internal/modules/mailbox/external_dns_verifier.go:107`）。
4. **查询失败等于“没有邮箱服务”。** MX 查询失败和确实没有 MX 都返回空列表，并建议“收发信”（[DOMAINS.md](../../contracts/mail/DOMAINS.md) 的 preview 说明）。遇到解析故障，正在收信的公司会被当成新域名。

## 3. 同行怎么做

标记：**[读]** 读过页面；**[摘]** 只看到搜索摘要；**[未证实]** 没找到官方说明。页面内容可能变化，查阅日期 2026-12-20。

### 3.1 对照

| 产品 | 验证域名与等待 | 自动写 DNS | 改 DNS 前能试吗 | 搬旧邮件 | 批量开号与邀请 |
|---|---|---|---|---|---|
| Google Workspace | TXT，约 10 分钟，确认最多 1 小时 [读][[G1]][g1]；另一页写最多 72 小时 [读][[G2]][g2] | 有 Domain Connect 模板 [读][[G3]][g3]；向导里怎么用 [未证实] | 能。MX 不动做试点 [读][[G4]][g4]；有 `test-google-a.com` 测试别名 [读][[G5]][g5] | 每次导入最多 100 个 IMAP 用户，可补增量 [读][[G6]][g6] | CSV，不发欢迎信 [读][[G7]][g7]；单个添加可发 48 小时有效的链接 [读][[G8]][g8] |
| Microsoft 365 | TXT、MX 或文件，约 10 分钟，最长 48 小时 [读][[M1]][m1] | GoDaddy、IONOS、Cloudflare 等走 Domain Connect [读][[M1]][m1] | 能。有 `onmicrosoft.com`；要求**先加用户再改 MX** [读][[M2]][m2]；可用转发做试点 [读][[M3]][m3] | IMAP，每个邮箱最多 50 万封 [读][[M4]][m4] | CSV，250 行 [摘]；结果可发邮件 [读][[M5]][m5] |
| Zoho Mail | TXT、CNAME 或 HTML，1–2 小时 [读][[Z1]][z1] | IONOS、GoDaddy、Cloudflare 一键 [读][[Z1]][z1] | 能与 Google 共存、分流 [读][[Z2]][z2]；15 天试用 [摘] | 向导，改 MX 后可再迁一次 [读][[Z3]][z3] | CSV 和邀请仅付费版 [读][[Z4]][z4] |
| Fastmail | 只查 DNS，几分钟到一天 [读][[F1]][f1] | 没看到一键；**识别注册商并给对应说明** [读][[F2]][f2] | 最长 30 天试用 [读][[F3]][f3]；试用期能否用自有域名 [未证实] | IMAP 导入，可持续抓取 [读][[F4]][f4] | 逐个添加 [读][[F5]][f5]；管理员批量导入 [未证实] |
| 飞书邮箱 | TXT 加 MX，各页等待时间不一致 [摘][[L1]][l1] | 各家图文教程 [摘][[L2]][l2]；自动写入 [未证实] | 四种启用方案，**先迁移后切换只需加 TXT** [摘][[L3]][l3] | 迁移工具、长期同步 [摘][[L4]][l4] | 表格批量 [摘][[L5]][l5] |
| 腾讯企业邮 / 企业微信 | MX 加 CNAME [读][[T1]][t1]；被占用时等 2–24 小时，另有 7 天保护期 [读][[T2]][t2] | [未证实]；有 MX、SPF、DMARC **自检工具** [读][[T3]][t3] | `.wecom.work` 试用域名（社区文章，现在是否还有 [未证实]）[[T4]][t4] | IMAP/POP [读][[T5]][t5]；中转域名 30 天 [读][[T6]][t6] | 表格模板、激活链接、邀请二维码 [读][[T7]][t7] |
| 阿里邮箱 | MX 10 分钟到 24 小时 [读][[A1]][a1]；验证最长 48 小时 [读][[A2]][a2] | 域名和邮箱在同一账号时一键 [读][[A1]][a1] | 配 DNS 前可以**建号和迁移**，有检测按钮和定时复查 [读][[A3]][a3] | 先迁移后切换，CSV 最多 1 万行 [读][[A4]][a4] | CSV，超过 3000 建议拆分 [读][[A5]][a5] |

### 3.2 把 DNS 交给 IT

- Zoho 有“发给 DNS 管理员”：把记录寄过去，对方可以直接完成验证 [读][[Z1]][z1]。
- Google、Microsoft、Fastmail、飞书、腾讯、阿里：[未证实] 有同类功能。
- 商业服务 Entri 有可分享的设置链接 [读][[E1]][e1]。它收费，不适合做开源产品的必需依赖。

### 3.3 我们采用和不采用

| 采用 | 来自 | 不采用 | 原因 |
|---|---|---|---|
| 先建邮箱，最后切 MX | Microsoft、阿里、飞书 | 默认要求改 DNS 服务器 | 影响网站，老板通常没有把握 |
| 识别 DNS 商，按它的字段名给说明 | Fastmail | 只给一张通用记录表 | 华为云的主机记录和优先级写法就不一样 |
| 一键转交 IT | Zoho | 收费 DNS 服务作必需依赖 | 自托管用户用不了 |
| 自动反复检查并说人话 | 阿里、腾讯 | 一键写 DNS 时顺带换 MX | Domain Connect 会移除冲突的 MX，提醒只是“可以”而非必须 [[D1]][d1]，等于没有确认就切换 |

## 4. Aha 时刻

### 4.1 定义

> **外面的人发到公司地址的一封真邮件，进入团队共享邮箱，由开通者以外的一位同事回复，并成功发出。**

这证明了三件事：公司地址能收、能发，而且同事能一起处理。只有“域名已验证”不算，那只是配置完成。

### 4.2 怎么量

| 指标 | 口径 | 第一阶段能否得到 |
|---|---|---|
| **北极星：团队首次协作回复用时** | 从创建团队，到第一封满足 4.1 的回复发送成功 | 不能精确得到：发出的邮件没有对 Web 公开发送人。第二阶段由 API 记录 |
| 7 天达成率 | 创建团队后 7 天内达成的比例 | 不能，也等第二阶段 |
| 首次收到外部邮件 | 共享邮箱第一封外来邮件 | 向导能在当前团队内显示，不汇总 |
| 首次回复成功 | 发送返回 `201` | 向导能在当前团队内显示，不汇总 |
| 域名验证用时 | `verified_at - created_at` | 已有数据，运营者可查 |

目标值（**建议，没有基线**）：有旧邮箱并走“先接入”的团队，开通者的操作在 10 分钟内；新域名从输入域名到收发成功，操作时间 15 分钟内，DNS 等待单独计。上线后先量两周再定目标。

### 4.3 最短路径

```text
A 等 DNS 时（推荐给已有邮箱的公司）
  输入 support@ 和应用专用密码 → 同步最近 14 天收件 → 邀请一位同事
  → 同事在 Zmail 里回复 → 达成（不改 DNS）

B 正式开通
  输入域名 → 加记录或转交 IT → 建邮箱 → 切换收信 → 收发测试 → 达成
```

A 的前提和限制，界面必须说清楚：

- 只接团队共用的地址。成员会看到这个邮箱的信，所以不要引导老板接入个人邮箱。
- 要能回复，必须用 IMAP 加应用专用密码，并填 SMTP。Gmail、Outlook 的登录授权接入**只读**。
- 只同步收件箱，最多 90 天，超过 5 MiB 的邮件跳过。
- 密码由服务端保存用于同步，界面沿用现有说明。没有应用专用密码的服务商走不了这条路。
- 共享成员必须已加入团队，所以先邀请，对方加入后再加进来。

## 5. 参与者、角色与权限

| 参与者 | 想完成什么 | 技术水平 |
|---|---|---|
| 团队所有者（老板） | 用公司地址收发，同事能一起处理 | 不懂 DNS |
| 团队管理员 | 替老板完成开通 | 略懂 |
| IT 同事或代理商 | 只加 DNS 记录，不关心 Zmail | 懂 DNS，可能没有账号 |
| 普通成员 | 加入、拿到邮箱、回信 | 不懂 |
| 实例运营者 | 启用域名模式和外部邮箱能力 | 懂 |

### 授权矩阵

“团队”都指当前团队，跨团队一律按现有规则拒绝。服务端规则不变，表中的向导可见性只是界面。

| 操作 | 所有者 | 管理员 | 普通成员 | 非成员 |
|---|---|---|---|---|
| 打开向导 | 可以 | 可以 | 看到说明页 | 不可以 |
| 查看域名状态（`/v1/mail-domains`，GET） | 可以 | 可以 | 可以（现有规则） | 不可以 |
| 预检域名 | 可以 | 可以 | 接口允许，界面不提供 | 不可以 |
| 连接、检查、启用收信、删旧 MX | 可以 | 可以 | 不可以 | 不可以 |
| 导入名单、邀请 | 可以 | 可以，受现有角色上限约束 | 不可以 | 不可以 |
| 建共享邮箱、接入共享外部邮箱 | 可以 | 可以 | 不可以 | 不可以 |
| 看转交说明 | 可以 | 可以 | 不提供 | 收到文本即可阅读，不访问系统 |

## 6. 流程：逐屏设计

路由：`/console/admin/setup?org=…&domain=…&step=…`。放在团队管理布局下。`step` 只是位置提示；能不能进入某一步由服务端数据决定。

```text
1 域名 → 2 现状确认 → 3 加记录 ⇄ 4 检查 → 5 建邮箱 → 6 邀请同事
                         │                              ↓
                         └ 转交 IT          7 切换收信（仅当别处正在收信）
   等待期随时可进入：先接入旧邮箱                         ↓
                                        8 收发测试 → 9 旧邮件 → 10 完成
```

顶部固定显示进度和“稍后继续”。每屏只有一个主按钮。

### 6.1 屏 1：输入域名

- 输入 `acme.com`。粘贴网址或邮箱时，自动取出域名并显示。
- 预检时保留输入框，只让按钮显示进度。
- 公共邮箱域名（如 gmail.com）和无效域名在这里提示。
- 团队已有未完成的域名时，先显示“继续设置 acme.com”。

### 6.2 屏 2：我们看到的情况

显示两项：DNS 托管在哪里、现在谁在收信。MX 名称由 Web 按主机名后缀翻译，认不出时直接显示主机名。

| 查到的情况 | 处理 |
|---|---|
| 有别处的 MX | 显示“正由 Google Workspace 收信”。固定以 `send_only` 连接，文案是“先不动现在的邮箱” |
| 没有 MX，或查询失败 | 必须问一句：“现在有人用 @acme.com 收信吗？”选“有”或“不确定”都走 `send_only`；选“没有”才走 `send_receive` |
| 已指向本实例 | 走 `send_receive` |
| 根域名有 CNAME | 说明它会与邮件记录冲突，不能继续加 MX 和 TXT；建议交给 IT，或换成 `mail.acme.com` 这样的子域名 |
| 域名被占用、不可用 | 显示契约中的错误和下一步 |

**怎么选最容易的模式：**

| 实例能力 | DNS 商 | 向导给出的方式 |
|---|---|---|
| 仅自带 DNS | 任意 | 加记录，不动 DNS 服务器 |
| 仅 Cloudflare | 域名已在运营者账号中 | 自动完成 |
| 仅 Cloudflare | 用户自己的 Cloudflare 账号 | 给出两条路：改 DNS 服务器，或连接自己的账号（“适合懂技术的人”，折叠） |
| 仅 Cloudflare | 其他 | 改 DNS 服务器；先核对导入的记录，再继续 |
| 两者都有 | 任意 | 第一阶段按 API 默认（Cloudflare）；第二阶段让用户选，并推荐自带 DNS |

用户不会看到 `send_only`、`own_dns` 这些词。

### 6.3 屏 3：添加记录

**自带 DNS：** 每条记录一张卡，含“类型、主机记录、记录值、优先级”，每个值都能单独复制。卡片标题说用途，例如“证明域名是你的”“让别人的邮箱信任你的信”。状态是“已找到”“还没找到”“需要修改”。

- 只显示还没完成的，完成的折叠。
- 服务端分两批给记录时（先 TXT，再其余），说明“第 1 批，共 2 批”。
- **SPF 冲突时是“修改现有记录”，不是“再加一条”。** 服务端已给出合并后的值，界面并排显示“现在的值”和“改成”。
- 桌面端另有“下载全部记录”，复用现有 zone 文件片段（`web/src/features/mailbox/components/domains/domain-records.tsx:130`）。

**按服务商给说明：**

| DNS 商 | 主机记录（根域名） | MX 优先级 | 特别提醒 | 官方说明 |
|---|---|---|---|---|
| 阿里云 | `@` | 单独一栏 | 解析线路选“默认” | [[N1]][n1] |
| 腾讯云 DNSPod | `@` | 单独一栏“MX 优先级” | **线路类型选“默认”**，否则海外查不到 | [[N2]][n2] |
| 华为云 | **留空** | **写进记录值**，如 `10 inbound-smtp…` | 复制按钮直接给合并后的值 | [[N3]][n3] |
| 西部数码 | 按其控制台提示 | 单独一栏（以官方页为准） | 只按 NS `myhostadmin.net` 识别 [摘] | [[N4]][n4] |
| Cloudflare | `@` | 单独一栏 | CNAME 必须关掉代理（灰色云朵） | [[N5]][n5] |
| GoDaddy、Namecheap | `@` | 单独一栏 | 只填子名称，不要重复填域名 | 上线前核对官方页 |
| 其他 | `@`，并提示“有的控制台要留空” | 单独一栏 | 给完整名称作备选 | 通用说明 |

**改 DNS 服务器（Cloudflare 托管）：** 先显示“我们复制到的现有记录”，要求核对网站和旧 MX；勾选“网站和邮箱的记录都在”后，才显示新 DNS 服务器地址。

**交给 IT：** 次要按钮“请同事来加”，打开面板：

1. 复制说明、用邮件发送（打开本机邮件程序）、下载文本。
2. 内容：目的一句话、域名、每条记录、服务商提示、**“先不要删除现有 MX”**、联系谁。只有公开的 DNS 信息，没有令牌、登录链接或成员名单。
3. 对方不用注册，加完后向导自己会发现。

第一阶段不做“把记录写进网址片段”的假链接：任何人都能在我们的域名下伪造一份记录。真正的链接在第二阶段，见 15.2。

### 6.4 屏 4：自动检查

页面可见时：前 1 分钟每 15 秒检查一次，之后每 60 秒一次，10 分钟后停止主动检查。后台任务覆盖的域名改为“我们每 10 分钟在后台检查”，其他的显示“立即检查”（范围见第 12 节）。页面隐藏立即停。等待 Cloudflare DNS 服务器时，只刷新列表，不反复请求检查，因为 Cloudflare 限制复查频率。

| 状态 | 用户看到的 |
|---|---|
| 还没找到 | 正常等待，不用红色。显示上次检查时间 |
| 名称写重了（查到 `x.acme.com.acme.com`） | 第一阶段没有这项检测，用提示文字覆盖；检测放到第二阶段 |
| 值不对 | 并排显示“现在的值”“应该的值” |
| 服务商拒绝或不可用 | 使用现有错误码文案，并补上 `domain.provider_propagating` 和 `domain.dns_drift` |
| 超过 24 小时 | 列出三个常见原因，突出“请同事来加” |
| 14 天未验证 | 系统会移除该连接；第 10 天起在向导顶部提醒。只有打开页面才能看到，通知在第二阶段 |

等待屏的主要内容不是进度条，而是“**趁现在：先把 support@ 接进来**”，见 6.10。

### 6.5 屏 5：建邮箱

验证通过后进入。一个大文本框，支持直接粘贴：

```text
alice@gmail.com
Bob Li, bob@example.org, bob
王芳	fang@example.net	fang
```

规则：每行按制表符或逗号分开；含 `@` 且不属于本域名的是联系邮箱；第三列是公司邮箱前缀，没有就用联系邮箱的前缀；有表头时沿用现有解析。本域名的地址不能当联系邮箱，因为对方可能收不到邀请，会提示补一个。

流程：粘贴 → 预览表（逐行可改）→ 试运行 `/v1/member-imports` → 显示会新建、已存在、有问题的数量 → 确认。一次最多 500 行，默认每个团队最多 50 个邮箱。**导入会同时发邀请**，按钮必须写明。

下面是共享邮箱：默认勾选 `support`，可选 `sales`、`hello`。建好后，已加入的同事直接授权；已邀请未加入的，用现有的待加入授权接口排队（`web/src/features/mailbox/services/mailbox-management-service.ts:113`）。

有旧邮箱的域名额外要求：**“把现在所有还在用的地址都列进来。没有列的地址，切换后别人发来会被退信。”** 需要勾选确认。系统没有 catch-all，也读不到旧服务商的地址列表，只能靠用户确认。

### 6.6 屏 6：邀请同事

- 显示“已邀请、已加入、已过期”，可重发。屏 5 已经邀请的不重复要求。
- 最突出的任务是“请一位同事一起处理 support@”，因为这是达成 aha 的条件。
- 一个人的团队可以选“现在只有我”，不会被卡住。

### 6.7 屏 7：切换收信（只在别处正在收信时出现）

进入条件：域名已验证，且至少有一个邮箱。页面分四块：

1. **会发生什么**：旧 MX 列表、新 MX；切换后新信到 Zmail，旧信仍在原来的地方。
2. **切换前**：
   - 可选：提前一天把旧 MX 的 TTL 降到 300 秒。[RFC 1034][r1] 建议在计划变更前降低 TTL。
   - 复制并保存旧 MX，用来回退。
   - 再核对一次邮箱地址清单。
3. **确认**：输入域名，勾选“我知道新邮件会从 Google Workspace 转到 Zmail”。
4. **操作**，按模式不同：
   - 自带 DNS：启用收信 → 显示“删掉这几条，加上这一条” → 自动检查。域名会回到“待完成”，已有邮箱仍能工作，但期间不能新建邮箱。
   - Cloudflare 托管：到 DNS 页删除旧 MX → 回向导点“完成切换”。两步之间没有 MX；发信方通常会重试，但仍应连着做完。第二阶段改成服务端一步完成。

切换后提示：**“旧邮箱先别停，至少保留 7 天。”** 缓存未过期的发信方仍会投到旧地址。回退方法：在 DNS 中恢复保存的旧 MX。Zmail 的数据不会删除。

### 6.8 屏 8：收发测试

1. **收**：显示 `support@acme.com` 和复制按钮，“用你的手机或个人邮箱给它发一封信”。进入时记下最新一封邮件，之后每 5 秒刷新一次收件列表，最长 5 分钟。只有之后到达、发件人不属于本域名的邮件才算。
2. **发**：收到后显示邮件摘要和“现在回复”。打开现有会话回复，接口返回 `201` 才算成功；`202` 显示“已排队”；失败时显示契约错误。
3. **一起处理**：可以“请同事来回复”，把会话链接给已加入、有发信权限的同事。

| 没收到 | 提示 |
|---|---|
| 60 秒 | 通常要 1 分钟左右，继续等 |
| 5 分钟 | 给出：地址是否拼对、MX 是否已切换、对方是否收到退信；“再等 5 分钟”或“稍后再测” |
| 刚验证不久 | Cloudflare 验证后可能要几分钟才接受发信，可以重试 |

还没切换 MX 时只测发信，并写明“收信要等切换之后”。

### 6.9 屏 9：搬旧邮件

第一阶段如实说明能做到什么：

- 接入旧邮箱，最近 90 天的收件可以在 Zmail 里看。它是单独的邮箱，不会并入新邮箱。
- 没有一次性搬走全部历史的功能。需要完整历史时，保留旧账号，或先从旧服务导出。
- 可以跳过。切换 MX **不会删除**旧邮件；停掉旧服务的付费账号则可能会。

### 6.10 随时可进入：先接入旧邮箱

入口在屏 2、屏 4 和首页清单，仅当实例提供 IMAP 接入时出现。

1. “你们现在最常用的公共邮箱是哪个？”例如 `support@acme.com`。
2. 选择服务商，给出获取应用专用密码的说明；已有的预设会填好 IMAP 和 SMTP。
3. 选择能看的同事和权限。只有已加入的成员可选；没有同事时先邀请，之后再添加。
4. 成功后打开收件箱：“这是 support@ 最近的邮件，直接回复，对方看到的仍是你的公司地址。”

### 6.11 屏 10：完成

显示三个结果：能收、能发、几位同事能处理。有一项没有完成时就写没有完成，不显示庆祝。下一步最多三个：设置签名、继续邀请、装到手机。

### 6.12 离开、恢复、权限、错误和手机

| 场景 | 行为 |
|---|---|
| 离开后恢复 | 打开向导时按第 9 节重新计算步骤；另一位管理员也能接着做 |
| 粘贴的名单 | 含同事邮箱，只留在内存，不写入本地存储；离开前提醒。已经提交的不受影响 |
| 保存的旧 MX | 切换后公共 DNS 就查不到了，所以确认前必须复制或下载；服务端保存放到第二阶段 |
| 普通成员 | 说明页：“请团队所有者或管理员来设置”，显示可联系的人 |
| 途中失去权限 | 写操作返回 `403` 后刷新会话，转到说明页 |
| 网络失败 | 保留输入，原地重试；不把“查不到”说成“不存在” |
| 两位管理员同时操作 | 重新读取后以服务端状态为准；重复启用收信是幂等的 |
| 手机（360 px 起） | 记录用卡片不用表格；主按钮固定在底部；名单改为一行一人。加 DNS 时建议“发到电脑上做”，复用转交说明 |
| 无障碍 | 状态用文字加图标；检查结果用 `aria-live="polite"`，内容变化时才播报；切换步骤后焦点移到标题 |

### 6.13 界面文案

i18n 键前缀 `mailbox.setup`。大括号是变量。

| 键 | English | 中文 |
|---|---|---|
| `entry.title` | Set up company email | 开通公司邮箱 |
| `entry.resume` | Continue setting up {domain} | 继续设置 {domain} |
| `nav.later` | Finish later | 稍后继续 |
| `domain.title` | What's your company's domain? | 你们公司的域名是什么？ |
| `domain.hint` | It's the part after @ in your email address, such as acme.com. | 就是邮箱地址里 @ 后面的部分，例如 acme.com。 |
| `domain.action` | Continue | 继续 |
| `domain.public` | {domain} is a public email service. Enter a domain your company owns. | {domain} 是公共邮箱服务。请输入公司自己的域名。 |
| `found.mxOther` | {service} receives mail for {domain} today. We'll leave it alone until you're ready to switch. | {domain} 现在由 {service} 收信。在你准备好切换之前，我们不会动它。 |
| `found.mxAsk` | Does anyone receive mail at @{domain} today? | 现在有人用 @{domain} 收信吗？ |
| `found.mxYes` / `found.mxNo` / `found.mxUnsure` | Yes / No / Not sure | 有 / 没有 / 不确定 |
| `found.cname` | {domain} points to another address with a CNAME, so email records can't be added to it. Ask your IT colleague, or use a subdomain such as mail.{domain}. | {domain} 用 CNAME 指向了别的地址，不能再加邮件记录。请找 IT 同事处理，或改用 mail.{domain} 这样的子域名。 |
| `records.title` | Add these records at {provider} | 到 {provider} 添加这些记录 |
| `records.titleUnknown` | Add these records where you manage {domain} | 到管理 {domain} 的地方添加这些记录 |
| `records.batch` | Part {current} of {total} | 第 {current} 批，共 {total} 批 |
| `records.spfEdit` | Edit your existing record. Don't add a second one. | 修改已有的这条记录，不要再加一条。 |
| `records.hostEmpty` | Leave this empty | 这里留空 |
| `records.line` | Choose "Default" for the line type. | 线路类型选“默认”。 |
| `records.done` | I've added them | 我加好了 |
| `nameservers.warning` | This moves all DNS for {domain}, including your website. Check that every record below is right first. | 这会把 {domain} 的全部解析搬过来，包括网站。请先核对下面的每条记录。 |
| `nameservers.confirm` | The records for our website and email are all here | 网站和邮箱的记录都在这里 |
| `handoff.open` | Ask a colleague to add them | 请同事来加 |
| `handoff.body` | Hi, we're setting up email for {domain}. Please add the DNS records below. Don't remove the existing MX records yet. You don't need a Zmail account, and we'll see the changes by ourselves. | 你好，我们在为 {domain} 开通邮箱，请帮忙添加下面的 DNS 记录。请先不要删除现有的 MX 记录。你不需要 Zmail 账号，加好后我们这边会自动看到。 |
| `handoff.copied` | Instructions copied | 说明已复制 |
| `check.waiting` | Not found yet. This is normal. DNS changes usually show up within minutes, but can take a day or two. | 还没查到，这很正常。DNS 改动通常几分钟生效，有时要一两天。 |
| `check.last` | Last checked {time} | 上次检查：{time} |
| `check.background` | You can close this page. We'll keep checking every 10 minutes. Come back any time to continue. | 可以关掉这个页面，我们会每 10 分钟检查一次。随时回来继续。 |
| `check.conflict` | This record has a different value | 这条记录的值不一样 |
| `check.now` / `check.should` | Now / Change to | 现在 / 改成 |
| `check.verified` | {domain} is ready | {domain} 可以用了 |
| `error.propagating` | The mail service hasn't picked up your records yet. No action needed; we'll check again. | 邮件服务还没读到你的记录。不用操作，我们会再检查。 |
| `error.drift` | A record that used to work has changed or gone missing. Put back the one marked below. | 有一条原来正常的记录被改动或删除了。请恢复下面标出的那条。 |
| `error.checkFailed` | We couldn't check right now. Your settings haven't changed. | 暂时没能检查，你的设置没有变化。 |
| `error.expiring` | {domain} will be removed from Zmail on {date} if it isn't verified. | 如果 {date} 前还没验证，{domain} 会从 Zmail 移除。 |
| `bridge.title` | While you wait, bring in support@{domain} | 趁现在，先把 support@{domain} 接进来 |
| `bridge.body` | Your team can read and answer its mail here today. No DNS changes needed. | 你的团队今天就能在这里一起看、一起回，不用改 DNS。 |
| `bridge.shared` | Everyone you choose can read this mailbox. Don't connect a personal one. | 你选的人都能看到这个邮箱的邮件，请不要接入个人邮箱。 |
| `bridge.readOnly` | Connected this way, you can read but not reply. Use an app password to reply. | 用这种方式接入只能看，不能回。要回复，请用应用专用密码。 |
| `mailboxes.title` | Who needs an email address? | 谁需要邮箱？ |
| `mailboxes.paste` | Paste a list, one person per line: name, current email, new address | 粘贴名单，一行一人：姓名, 现在的邮箱, 新地址 |
| `mailboxes.unreachable` | Use an address they can open today, so they get the invitation. | 请填对方现在能打开的邮箱，否则收不到邀请。 |
| `mailboxes.submit` | Create {mailboxes} mailboxes and send {invites} invitations | 创建 {mailboxes} 个邮箱，并发出 {invites} 封邀请 |
| `mailboxes.allListed` | I've listed every address we still use. Mail to any other address will bounce after the switch. | 我已列出所有还在用的地址。切换后，发到其他地址的邮件会被退回。 |
| `mailboxes.leave` | Leave? The list you pasted won't be saved. | 要离开吗？粘贴的名单不会保存。 |
| `invite.title` | Ask a colleague to handle {address} with you | 请一位同事和你一起处理 {address} |
| `invite.alone` | It's just me for now | 现在只有我 |
| `switch.title` | Switch incoming mail to Zmail | 把收信切换到 Zmail |
| `switch.body` | New mail for @{domain} will arrive in Zmail instead of {service}. Mail you already have stays in {service}. | 发到 @{domain} 的新邮件将进入 Zmail，不再进入 {service}。已有的邮件仍在 {service}。 |
| `switch.save` | Save your current MX records. You'll need them to switch back. | 请保存现在的 MX 记录，要切回去时会用到。 |
| `switch.notReady` | Create your mailboxes first, or mail will bounce. | 请先建好邮箱，否则来信会被退回。 |
| `switch.action` | Start switching | 开始切换 |
| `switch.keepOld` | Keep {service} running for at least 7 days. Some mail may still go there. | {service} 至少再保留 7 天，期间可能还有邮件发到那里。 |
| `test.receive` | Send an email to {address} from your phone or personal account | 用手机或个人邮箱，给 {address} 发一封信 |
| `test.waiting` | Watching for your email… | 正在等你的邮件… |
| `test.arrived` | It's here. Now reply to it. | 收到了，现在回复它。 |
| `test.sent` | Sent. {address} can receive and send. | 发出去了。{address} 能收也能发了。 |
| `test.timeout` | Nothing yet. Check the address, and whether you got a bounce message. | 还没收到。请检查地址是否写对，以及有没有收到退信。 |
| `old.body` | You can read the last 90 days of your old inbox here, in a separate mailbox. Zmail can't move your full history yet. | 你可以在这里查看旧收件箱最近 90 天的邮件，它是一个单独的邮箱。Zmail 暂时还不能搬走全部历史邮件。 |
| `done.title` | {domain} is up and running | {domain} 已经开通 |
| `done.partial` | Almost done: {remaining} left | 快好了，还剩 {remaining} 项 |
| `member.blocked` | Ask a team owner or admin to set up company email. | 请团队所有者或管理员来开通公司邮箱。 |

`check.background` 只在后台任务确实覆盖时显示（待生效的 Cloudflare 区域、待验证的自带 DNS 域名）；其他情况显示“立即检查”按钮。它也不承诺“会通知你”，因为现在没有通知，第二阶段加上后再改。

## 7. 模块与归属

| 模块 | 负责 | 不负责 |
|---|---|---|
| API `maildomain` | 预检、连接、检查、启用收信的 HTTP | 向导步骤 |
| API `mailbox` | DNS 查询与识别、记录计算、邮箱、外部邮箱 | Web 文案和服务商教程 |
| API 组织与名单导入 | 邀请、成员、批量导入 | 域名 |
| Web 新增 `features/mailbox/components/setup/` | 步骤推导、屏幕、转交文本、粘贴解析 | 任何业务规则的最终判断 |
| Web BFF | 校验并转发；新增转发 `sharing` | 保存进度或密码 |
| Admin | 第一阶段不变 | |

`web/` 与 `api/` 只通过 `contracts/` 中的 HTTP 行为连接。

## 8. 领域模型、数据与持久化

**第一阶段没有新表、新列、索引、迁移或回填。** 复用：

| 数据 | 唯一写入者 | 向导怎么用 |
|---|---|---|
| 邮件域名、区域、记录检查结果 | API `maildomain` / `mailbox` | 决定步骤 2–4、7 |
| 邮箱、成员权限、待加入授权 | API `mailbox` | 决定步骤 5 |
| 邀请、成员 | API 组织模块 | 决定步骤 6 |
| 外部连接 | API `mailbox` | 决定“先接入旧邮箱”是否完成 |

新增的只是**响应中的值**，每次查询得出，不入库：DNS 商标识、现有 SPF、CNAME 冲突、相对主机名。

删除与保留：没有新数据，沿用现有规则。粘贴的名单只在页面内存中；外部邮箱密码沿用现有加密保存规则，Web 不留存。

不变量：

1. `existing_mx` 中有别处的服务，或用户没有明确选“没有”时，向导只能以 `send_only` 连接。
2. 没有邮箱时，向导不能启用收信。
3. 向导不自动删除任何 DNS 记录。
4. 转交内容不含任何凭据、成员或邮箱名单。
5. “收到”和“已发送”只由真实邮件或发送结果决定，不能手动勾选。

## 9. 状态机

域名状态（API 已有，不改）：

```text
连接 ──► pending ──全部记录正常──► verified
            ▲                          │
            └──── 记录变化或启用收信 ───┘
pending 且从未验证超过 14 天 ──► 移除
```

向导步骤是**推导值**，没有自己的存储。按顺序取第一个成立的：

| 条件（服务端数据） | 进入 |
|---|---|
| 没有自有域名 | 屏 1 |
| 域名 `pending`，`verified_at` 为空 | 屏 3 或屏 4 |
| 域名 `pending`，`verified_at` 有值，能力为 `send_receive` | 屏 7 的检查部分（切换中）；若没有进行过切换则显示 `error.drift` |
| 域名 `verified`，该域名没有邮箱 | 屏 5 |
| 没有其他成员，也没有有效邀请，且本次没有选“现在只有我” | 屏 6 |
| 能力为 `send_only` | 屏 7 |
| 该域名的邮箱还没有外来邮件或回复 | 屏 8 |
| 其他 | 屏 10 |

- “切换中”与“记录漂移”在服务端看起来相同：都是已验证过、现在 `pending`。区分办法是看是否**仅 MX 异常**：是，则显示切换步骤；否则显示漂移提示。两种画面都给出同一组待修记录，判断错了也不影响操作。
- “现在只有我”只保存在当前浏览器，与现有清单的做法一致；换设备会再问一次。
- 用户可以回看已完成的步骤。切换到未满足条件的步骤时，回到推导出的步骤并说明原因。
- 屏 8 的判断：列出该域名上当前用户可读的邮箱，看是否有外来会话。管理员看不到别人的私人邮箱，所以以共享邮箱为主。

## 10. HTTP 契约

### 10.1 第一阶段的 API 变更（全部为新增字段）

`/v1/mail-domain-previews`（POST）响应新增：

| 字段 | 类型 | 含义 |
|---|---|---|
| `detected_dns_provider` | string，可省略 | `alibaba_cloud`、`tencent_dnspod`、`huawei_cloud`、`west_cn`、`godaddy`、`namecheap`、`cloudflare`；认不出或查询失败时省略。客户端把未知值当作没有识别 |
| `existing_spf` | string，可省略 | 该名称现有的 SPF 文本 |
| `has_cname_conflict` | boolean | 该名称已有 CNAME；查询失败为 `false` |

`MailDomainRecord`：

| 变更 | 说明 |
|---|---|
| `purpose` 枚举加 `verification` | **API 现在就会返回**，这是补契约 |
| 新增 `relative_name`，可省略 | 相对主域名的主机名，根为 `@`；服务端已计算，只是没有输出 |

`last_error_code` 表补充 `domain.provider_propagating` 和 `domain.dns_drift`（`api/internal/modules/mailbox/domainsetup/error.go:17`），也是已有行为。

同时调整 `enrichExternalDNSPreview`（`api/internal/modules/mailbox/external_dns_domain_service.go:617`）：NS、CNAME、SPF 查询在任何自有域名模式下都执行；“识别 SES 的 MX”仍只在自带 DNS 启用时执行。NS 后缀补全：

| DNS 商 | 新增后缀 |
|---|---|
| 华为云 | `huaweicloud-dns.com`、`.cn`、`.net`、`.org`，以及旧的 `hwclouds-dns.com`、`.net` [[N6]][n6] |
| DNSPod | `dnsv2.com`、`dnsv3.com`、`dnsv4.com`、`dnsv5.com` [[N7]][n7] |
| 西部数码 | `myhostadmin.net` [摘] |

**发布顺序：先 Web，后 API。** Web 用严格对象校验，遇到未知字段会拒绝整个响应；所以 Web 要先把这些字段设为可选。回滚顺序相反。其他严格客户端同样受影响，需写入 `CHANGELOG.md`。

### 10.2 命令

预检，有变更：

```text
COMMAND PreviewMailDomain(viewer, organization_id, name)
  BIND name，最多 253 个字符
  VALIDATE 规范化后是可用域名，否则 RETURN 422 MAILBOX.DOMAIN_INVALID
  AUTHORIZE viewer 是该团队的成员（规则不变）
  LOAD MX、NS、CNAME、TXT，并行查询，各自有现有的超时
  REQUIRE 不是共享域名，否则 RETURN 409 MAILBOX.DOMAIN_TAKEN
  DERIVE suggested_capability（规则不变）、detected_dns_provider、existing_spf、has_cname_conflict
  单项查询失败时，省略该字段或返回 false；不使整个请求失败
  BEGIN TRANSACTION 不适用：只读，不写任何数据
  COMMIT 不适用
  AFTER COMMIT 无事件、无副作用
  RETURN 200 MailDomainPreview
```

接入共享外部邮箱，API 已有，Web 和 BFF 新接 `sharing`：

```text
COMMAND BindSharedConnectedMailbox(viewer, organization_id, credentials, sharing)
  BIND provider、host、port、username、password、smtp_host、smtp_port、sharing.display_name、sharing.members
  VALIDATE BFF 和 API 各自校验；members 为 1–100 个不重复的用户，权限为 view、send、manage
  AUTHORIZE viewer 为 owner 或 admin，否则 RETURN 403 PERMISSION.DENIED，不联系邮件服务器
  LOAD 当前成员
  REQUIRE members 都是当前成员，否则 RETURN 422 MAILBOX.ACCESS_INVALID
  REQUIRE 服务端登录 IMAP 和 SMTP 成功（事务之外，最长 45 秒）
  DERIVE 账号与显示名，以服务端登录结果为准
  BEGIN TRANSACTION
    写连接、共享邮箱、成员和访问记录
  COMMIT
  AFTER COMMIT worker 首次同步
  RETURN 连接与邮箱
```

启用收信，API 已有，向导增加前置检查：

```text
COMMAND EnableReceiving(viewer, organization_id, domain_id)
  BIND domain_id
  VALIDATE 正整数
  AUTHORIZE viewer 为 owner 或 admin，域名属于该团队
  LOAD 域名
  REQUIRE 托管区域不在 pending，否则 RETURN 409 MAILBOX.ZONE_PENDING
  REQUIRE（仅 Web）域名已验证、至少有一个邮箱、已确认地址清单、已保存旧 MX
  DERIVE 已经是 send_receive 时，RETURN 200 原样返回（幂等）
  BEGIN TRANSACTION
    capability = send_receive
  COMMIT
  AFTER COMMIT 安排一次设置；同一域名同时只运行一个
  RETURN 域名，setting_up = true
```

“仅 Web”的检查是防误操作，不是安全边界：直接调用 API 仍能跳过。第二阶段的原子切换在服务端加入相同条件。

### 10.3 复用的接口（行为不变）

| 用途 | 接口 | 幂等与并发 |
|---|---|---|
| 连接 | `/v1/mail-domains`（POST） | 重复名称返回契约错误；向导先读列表再决定继续还是新建 |
| 检查、重新设置 | `/v1/mail-domains/:domain_id/checks`、`/setups`（POST） | 每个域名同时只有一个设置 |
| 删除旧 MX | 现有 DNS 记录接口 | 以服务端锁定规则为准 |
| 批量开号 | `/v1/member-imports`（POST），先试运行 | 重复导入会对齐已有状态，不重复建号 |
| 共享邮箱 | `/v1/mailboxes`（POST） | 地址唯一 |
| 待加入授权 | `/v1/mailboxes/:mailbox_id/pending-members`（POST） | 同一邮箱地址重复提交即更新 |
| 邀请 | `/v1/organizations/:id/invitations`（POST） | 沿用现有规则 |
| 收件、回复 | 现有收件列表和发信接口 | 回复按钮防重复点击 |

列表的分页、过滤和排序都不变。

### 10.4 错误

| HTTP | error_code | 何时 | 向导怎么处理 |
|---|---|---|---|
| 422 | `MAILBOX.DOMAIN_INVALID` | 域名不可用 | 留在屏 1，字段下提示 |
| 409 | `MAILBOX.DOMAIN_TAKEN` | 共享域名或已被别的团队占用 | 说明并提供换域名；不透露对方是谁 |
| 409 | `MAILBOX.ZONE_PENDING` | DNS 服务器还没生效 | 回屏 4 |
| 422 | `MAILBOX.DOMAIN_NOT_VERIFIED` | 还不能建邮箱 | 回屏 4，保留名单 |
| 429 | `COMMON.RATE_LIMITED` | 请求过多 | 按 `Retry-After` 停止自动检查 |
| 502 | `MAILBOX.DOMAIN_PROVIDER_FAILED` | Cloudflare 或 SES 失败 | 保留位置，可重试 |
| 403 | `PERMISSION.DENIED` | 失去管理权限 | 转到说明页 |
| 422 | `MAILBOX.ACCESS_INVALID` | 共享成员已离开 | 刷新成员，重新选择 |
| 502 | `MAILBOX.DELIVERY_FAILED` | 测试回复没有发出 | 不标记完成，可重试 |

错误码的准确前缀和全集以 [DOMAINS.md](../../contracts/mail/DOMAINS.md)、[EXTERNAL_MAIL.md](../../contracts/mail/EXTERNAL_MAIL.md)、[DELIVERY.md](../../contracts/mail/DELIVERY.md) 为准，实现时不新造。

## 11. 跨模块流程与派生记录

```text
粘贴名单 ─Web─► 名单导入 API ─► 邀请 + 预留邮箱 ─► 邀请邮件
                                      │
同事接受邀请 ─► 成为成员 ─► 邮箱归属生效 ─► 待加入授权生效 ─► 能看 support@
外来邮件 ─► 共享邮箱 ─► 向导刷新看到 ─► 同事回复 ─► 发送结果
```

| 派生记录 | 触发 | 唯一归属 | 去重 |
|---|---|---|---|
| 邀请、预留邮箱 | 名单导入确认 | 名单导入 API | 按邮箱地址对齐，不重复 |
| 共享邮箱授权 | 同事加入 | `mailbox` 待加入授权 | 邮箱加成员唯一 |
| Cloudflare 收信规则 | 建邮箱或启用收信 | `mailbox` | 每个地址一条 |
| 向导步骤 | 每次打开 | Web 推导 | 不存储 |

部分失败：名单导入按行返回结果，成功的行保留，失败的行可修改后再提交。共享邮箱建好、但某个待加入授权失败时，显示该同事并提供重试，不回滚邮箱。

## 12. 异步、事件与定时任务

第一阶段**不新增** worker、队列或事件。

| 现有任务 | 负责 | 失败时 |
|---|---|---|
| `mail:zone:work --poll=10m` | 检查待生效的 Cloudflare 区域和待验证的自带 DNS 域名，14 天未验证则移除；已验证的自带 DNS 域名每天复查一次。**区域已生效但仍待完成的 Cloudflare 域名不在后台检查范围** | 下一轮重试。向导显示上次检查时间；自托管实例没有运行该 worker 时，`checked_at` 会停住，超过 30 分钟就不显示“我们会自动检查”，改为“请手动检查” |
| 域名设置 | 约 1 分钟，有 2 分钟上限 | 写入 `last_error_code`，可重新设置 |
| 外部邮箱同步 | 首次同步与增量 | 沿用退避和重连提示 |

浏览器的自动检查只是加快反馈，不替代后台任务。

## 13. 界面实现要求

### 13.1 要改的文件

**Web**

| 文件 | 改动 |
|---|---|
| `web/src/features/mailbox/schema-modules/domain-schemas.ts` | 切片 0：接受 `verification`、可选 `relative_name`；预检的三个可选字段 |
| `web/src/features/mailbox/components/domains/domain-records.tsx` | `verification` 的用途文案；两个新错误码；导出可复用的记录卡 |
| `web/src/features/mailbox/hooks/use-mail-domains.ts` | 自带 DNS 待验证时也刷新；可见时的检查节奏 |
| `web/src/app/(protected)/(console)/console/admin/setup/page.tsx`（新） | 向导路由 |
| `web/src/features/mailbox/components/setup/*`（新） | 各屏；重步骤延迟加载 |
| `web/src/features/mailbox/utils/setup-step.ts`（新） | 步骤推导，纯函数 |
| `web/src/features/mailbox/utils/dns-provider-guides.ts`（新） | 字段名、留空规则、优先级合并、官方链接、MX 服务名 |
| `web/src/features/mailbox/utils/dns-handoff.ts`（新） | 转交文本 |
| `web/src/features/mailbox/utils/roster-csv.ts` | 支持无表头的粘贴，保持有表头时的行为 |
| `web/src/features/mailbox/services/external-mail-service.ts`、`web/src/features/mailbox/server/external-mail-route.ts`、`web/src/features/mailbox/components/external-password-form.tsx` | 传递并校验 `sharing` |
| `web/src/features/mailbox/components/onboarding-checklist.tsx` | 第 2–4 步进入向导；去掉团队“先用共享域名”的误导 |
| `web/src/features/mailbox/components/domains/use-connect-domain-form.ts`、`connect-domain-form.tsx` | 域名页保留；发现别处 MX 时明确说明，不再像没有反应 |
| `web/src/features/mailbox/components/mail-zone-nameservers.tsx` | NS 识别改用共用的表 |
| `web/src/features/mailbox/server/mock-domain-store.ts` | 自带 DNS 示例，含 `verification` |
| `web/src/constants/routes.ts`、`web/src/i18n/modules/{console,mailbox}/{en-US,zh-Hans}.ts` | 路由与文案 |
| `web/performance-budgets.json` | 先用延迟加载满足现有上限，超出时再单独说明 |

**API 与契约**

| 文件 | 改动 |
|---|---|
| `api/internal/modules/maildomain/dto.go`、`handler.go` | 输出新增字段 |
| `api/internal/modules/mailbox/external_dns_domain_service.go` | 放宽预检的条件 |
| `api/internal/modules/mailbox/external_dns_verifier.go` | NS 后缀 |
| `contracts/mail/DOMAINS.md`、`contracts/openapi.yaml` | 10.1 的内容 |
| `web/src/http/generated/openapi.ts`、`admin/src/http/generated/openapi.ts` | 重新生成 |
| `CHANGELOG.md`、`UPGRADING.md` | “先升级 Web，再升级 API” |

当前有其他会话正在改 `contracts/openapi.yaml`、生成文件、`CHANGELOG.md`、`UPGRADING.md` 和 `performance-budgets.json`。等它们合并后再开始，或在独立分支上做。

### 13.2 加载、空、错误、无权限

6.4 和 6.12 已逐项定义。所有写操作成功后，使域名、邮箱、成员相关查询失效；提交中禁用主按钮。

## 14. 安全、隐私、运维与可观测性

| 风险 | 处理 |
|---|---|
| 切换后漏掉地址，来信被退 | 启用前必须建好邮箱并确认清单；这是剩余风险，系统无法核对旧服务的地址 |
| 改 DNS 服务器影响网站 | 核对导入记录后才显示新地址；默认推荐不改的方式（第二阶段可选） |
| 冒用转交说明 | 只给文本，不给可伪造的网页；说明里写明域名和联系人 |
| 接入个人邮箱导致泄露 | 接入前明确提示谁能看到；默认只勾选开通者自己，其他人要主动选择 |
| 密码 | 不写日志、不进网址、不存浏览器；沿用服务端加密 |
| 自动检查加重 DNS 和 SES 请求 | 有节奏、有上限、隐藏即停；收到 `429` 停止。`/checks` 目前没有限流，自托管规模下可接受，公开服务应观察 |
| DNS 返回内容不可信 | 现有 MX、SPF、冲突值都当纯文本显示并限制长度；拼邮件和下载文本时去掉控制字符 |
| 有人反复预检别人的域名 | 信息本来就公开；要求登录且为团队成员 |

审计：连接、启用收信、邀请、授权继续用各模块现有记录。第一阶段不新增审计事件。

可观测：不加第三方统计，也不向外发送域名。上线后，运营者用已有的 `created_at`、`verified_at`、`last_error_code` 看验证用时和失败原因；北极星指标等第二阶段。支持人员可让用户提供转交文本和 `last_error_code`，都不含凭据。

发布与回退：切片 0 可单独发布。向导只增加入口，旧的域名页一直可用；出问题时移除清单和域名页的入口即可，已建立的域名、邮箱不受影响。

## 15. 交付切片

### 15.1 第一阶段

| 切片 | 内容 | 依赖 | 完成标准 |
|---|---|---|---|
| **0 修复** | Web 接受 `verification`；自带 DNS 待验证时自动刷新；补两个错误码 | 无 | 真实形状的自带 DNS 响应能显示；连接成功后不再报错 |
| **1 能走完的新域名** | 向导骨架、屏 1–5、8、10；恢复；手机布局；转交文本 | 0 | 新域名从输入走到收发成功，不离开向导（加 DNS 除外） |
| **2 识别与说明** | API 新字段、NS 名单、服务商说明、SPF 修改提示 | 1；Web 先发 | 阿里云、DNSPod、华为云、Cloudflare 各显示正确字段 |
| **3 安全切换** | 屏 2 的旧邮箱判断、屏 7、地址清单确认 | 1 | 有旧 MX 的域名只能以 `send_only` 开始；没有邮箱不能切换 |
| **4 等待期的价值** | `sharing` 贯通、先接入旧邮箱、屏 6 和屏 9 | 1 | 不改 DNS，同事能看到并回复 `support@` 的邮件 |

切片 2、3、4 在切片 1 之后可以并行，但都会碰 i18n 文件，要协调合并。只做切片 0 和 1 时，有旧 MX 的域名仍转到现有域名页，不进入向导的切换步骤。

### 15.2 以后

按价值排序：

1. **IT 专用链接**：新表 `mail_domain_handoffs`（团队、域名、令牌哈希、到期时间、撤销时间、创建人）。管理员创建和撤销；公开页面只能看这个域名的记录并请求一次限流检查，不能改任何设置。默认 7 天到期。
2. **完成通知**：域名可用、记录漂移、快到期时，发站内通知和邮件。之后界面才能说“会通知你”。
3. **aha 指标**：API 记录首次收到外来邮件、首次由非开通者回复；运营者看汇总，不含邮件内容。
4. **服务端一步切换**：检查邮箱清单，保存旧 MX，删除旧的、加入新的；可回退。预检同时区分“没有 MX”和“没查到”。
5. **自动写 DNS**：先做 Cloudflare 的 Domain Connect。它要求签名，用 `SPFM` 合并 SPF [[D2]][d2]，并需逐家提交模板 [[D3]][d3]；只写验证和发信记录，不碰 MX。阿里云有 OAuth 的 `/acs/alidns` 权限 [[D4]][d4]，范围和审核要求 [未证实]。已公布的服务商名单没有阿里云、DNSPod、华为云和西部数码 [[D5]][d5]。
6. **搬全部旧邮件**：进入正式邮箱，含已发送和文件夹，可补增量。
7. **同时启用两种模式时让用户选择**：连接接口增加可选的 `dns_mode`。
8. **未知地址保护**：切换后的前几天，把发到未建地址的来信暂存给管理员，减少退信。

## 16. 测试与验证

| 要证明的 | 测试 |
|---|---|
| 自带 DNS 响应能被 Web 接受 | 扩充 `web/src/test/own-dns-domain-ui.test.tsx`，用完整 9 条记录，含 `verification` |
| 先发布 Web 不会坏 | 同一 schema 分别解析没有新字段和有新字段的响应 |
| 步骤推导 | 新 `setup-step.test.ts`，覆盖第 9 节每一行，以及切换中与漂移 |
| 有旧 MX 时不会选收发信 | 向导测试：有 MX、空列表、查询失败三种；选“不确定”也发送 `send_only` |
| 没有邮箱不能切换 | 按钮不可用，且没有发出启用收信的请求 |
| 服务商字段 | 纯函数测试：华为云根域名留空，MX 值含优先级；DNSPod 显示默认线路；未知商家有通用说明 |
| 粘贴解析 | 只有邮箱、逗号、制表符、中文名、重复、本域名地址、超过 500 行、原有带表头格式 |
| 转交内容 | 不含组织令牌、邀请链接、成员；含“不要删除现有 MX”；去掉控制字符 |
| 检查节奏 | 假时钟：15 秒、60 秒、10 分钟停止、隐藏即停、`429` 停止 |
| 收发测试不误报 | 旧邮件和本域名来信不算；`202` 不显示成功 |
| `sharing` | BFF 路由测试：owner/admin、非法权限、空成员；错误不回显密码 |
| 权限 | 普通成员看到说明页；API 的 `403` 仍被正确处理 |
| API 识别和条件 | Go 测试：每个 NS 后缀、相似但不匹配的后缀、仅 Cloudflare 模式也有 DNS 商、单项超时 |
| 契约 | 路由目录与 OpenAPI 检查，两个生成客户端一致 |
| 浏览器 | Playwright：新域名主路径、有旧 MX 的切换路径、360 px 宽、键盘操作、中英文 |

没有新 SQL，所以没有新的 PostgreSQL 测试。命令：

```bash
cd web && corepack pnpm vitest run src/test/own-dns-domain-ui.test.tsx src/test/mail-domains-ui.test.tsx
```

```bash
cd web && corepack pnpm type-check && corepack pnpm lint
```

```bash
cd api && go test ./internal/modules/maildomain/... ./internal/modules/mailbox/...
```

```bash
cd api && make route-catalog-check
```

上线前还要人工做：用真实的测试域名，在自带 DNS 和 Cloudflare 两种模式各走一遍；找 3–5 位不懂 DNS 的人操作新域名流程，记录卡在哪里。这些没有做过。

## 17. 验收标准

1. 有旧 MX 的公司按向导操作，在确认切换之前，MX 没有变化。
2. 切换前，用户已看到旧 MX、确认过地址清单，且 Zmail 里至少有一个邮箱。
3. 关闭浏览器后，由另一位管理员打开，回到正确的步骤，不重复创建域名或邮箱。
4. IT 同事只靠转交文本就能加完记录，不用 Zmail 账号；向导自动识别完成。
5. 配置了外部邮箱的实例上，不改 DNS 也能让同事从共享旧邮箱回复。
6. 完成页只显示真正发生过的收、发和协作。
7. 所有新文案有中英文，360 px 宽可用。

## 18. 待定事项（均有默认值，无阻塞）

| 事项 | 默认 | 负责人 | 最迟决定 | 改变默认的影响 |
|---|---|---|---|---|
| 有旧邮箱时是否强制先“只发信” | 强制；高级用户仍可用域名页 | 产品 | 切片 3 前 | 允许跳过会重新带来丢信风险 |
| 第一阶段是否做 IT 链接 | 不做，先用文本 | 产品 | 切片 1 前 | 要加新表、公开接口和安全评审 |
| Cloudflare 托管时谁删旧 MX | 用户在 DNS 页删 | 产品 | 切片 3 前 | 自动删除需要先做服务端保存和回退 |
| 粘贴的名单是否保存草稿 | 不保存 | 产品 | 切片 1 前 | 保存会在浏览器留下同事邮箱 |
| 第一家自动写 DNS | Cloudflare | 产品与工程 | 第二阶段 | 若用户主要在国内，阿里云应优先；先看 `detected_dns_provider` 的分布 |
| 两种模式都启用时推荐哪种 | 第一阶段沿用 Cloudflare；第二阶段推荐自带 DNS | 产品与运营者 | 第二阶段 | 需要 `dns_mode` 字段 |

## 19. 就绪检查

- [x] 范围、角色、流程、失败和等待状态已定义。
- [x] 每条规则有唯一归属；Web 不成为第二个写入者。
- [x] 第一阶段没有数据迁移；契约只新增字段，发布顺序已写明。
- [x] 授权沿用服务端规则，界面检查没有当作安全边界。
- [x] 第一个切片可独立实现和验证。
- [x] 未决事项不影响第一阶段的数据模型和授权，且都有默认值。

[g1]: https://knowledge.workspace.google.com/admin/domains/verify-your-domain-for-google-workspace
[g2]: https://knowledge.workspace.google.com/admin/domains/verify-your-domain-with-a-txt-record
[g3]: https://github.com/Domain-Connect/Templates
[g4]: https://knowledge.workspace.google.com/admin/getting-started/run-a-5-step-pilot
[g5]: https://knowledge.workspace.google.com/admin/gmail/advanced/deliver-email-to-multiple-inboxes-with-dual-delivery
[g6]: https://knowledge.workspace.google.com/admin/migrate/migrate-email-with-the-new-data-migration-service
[g7]: https://knowledge.workspace.google.com/admin/users/add-or-update-multiple-users-from-a-csv-file
[g8]: https://knowledge.workspace.google.com/admin/users/add-an-account-for-a-new-user
[m1]: https://learn.microsoft.com/en-us/microsoft-365/admin/setup/add-domain?view=o365-worldwide
[m2]: https://learn.microsoft.com/en-us/microsoft-365/admin/get-help-with-domains/create-dns-records-at-any-dns-hosting-provider?view=o365-worldwide
[m3]: https://learn.microsoft.com/en-us/microsoft-365/admin/misc/pilot-microsoft-365-from-my-custom-domain?view=o365-worldwide
[m4]: https://learn.microsoft.com/en-us/exchange/mailbox-migration/migrating-imap-mailboxes/migrating-imap-mailboxes
[m5]: https://learn.microsoft.com/en-us/microsoft-365/enterprise/add-several-users-at-the-same-time?view=o365-worldwide
[z1]: https://www.zoho.com/mail/help/adminconsole/domain-verification.html
[z2]: https://www.zoho.com/mail/help/adminconsole/coexistence-with-gsuite.html
[z3]: https://www.zoho.com/mail/help/adminconsole/migration.html
[z4]: https://www.zoho.com/mail/help/adminconsole/adding-users.html
[f1]: https://www.fastmail.com/help/articles/1500000280261
[f2]: https://www.fastmail.com/help/articles/360060591133
[f3]: https://www.fastmail.com/help/articles/1500000277442
[f4]: https://www.fastmail.com/help/articles/360060590593
[f5]: https://www.fastmail.com/help/articles/360058752594
[l1]: https://www.feishu.cn/hc/zh-CN/articles/791791470063
[l2]: https://www.feishu.cn/hc/zh-CN/articles/360049067803
[l3]: https://www.feishu.cn/hc/zh-CN/articles/670282738496
[l4]: https://www.feishu.cn/hc/zh-CN/articles/815511323958
[l5]: https://www.feishu.cn/hc/zh-CN/articles/360042714814
[t1]: https://open.work.weixin.qq.com/help2/pc/19809
[t2]: https://open.work.weixin.qq.com/help2/pc/19816
[t3]: https://open.work.weixin.qq.com/help2/pc/15333
[t4]: https://cloud.tencent.com/developer/article/2444716
[t5]: https://open.work.weixin.qq.com/help2/pc/19831
[t6]: https://open.work.weixin.qq.com/help2/pc/19836
[t7]: https://open.work.weixin.qq.com/help2/pc/19824
[a1]: https://help.aliyun.com/zh/document_detail/36723.html
[a2]: https://help.aliyun.com/zh/document_detail/443547.html
[a3]: https://help.aliyun.com/zh/document_detail/36698.html
[a4]: https://help.aliyun.com/zh/document_detail/36730.html
[a5]: https://help.aliyun.com/zh/document_detail/48846.html
[e1]: https://developers.entri.com/connect/shared-links.md
[n1]: https://help.aliyun.com/zh/dns/pubz-add-mailbox-resolution
[n2]: https://docs.dnspod.cn/dns/help-mx/
[n3]: https://support.huaweicloud.com/usermanual-dns/dns_usermanual_06013.html
[n4]: https://www.west.cn/docs/60366.html
[n5]: https://www.zoho.com/mail/help/adminconsole/cloudflare.html
[n6]: https://support.huaweicloud.com/dns_faq/dns_faq_012.html
[n7]: https://cloud.tencent.com/document/product/302/79833
[r1]: https://www.rfc-editor.org/rfc/rfc1034.txt
[d1]: https://www.ietf.org/archive/id/draft-ietf-dconn-domainconnect-01.txt
[d2]: https://developers.cloudflare.com/dns/reference/domain-connect/
[d3]: https://raw.githubusercontent.com/Domain-Connect/spec/master/Domain%20Connect%20Spec%20Draft.adoc
[d4]: https://help.aliyun.com/zh/ram/overview-of-oauth-applications
[d5]: https://www.domainconnect.org/dns-providers/
