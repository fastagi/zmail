# 内置邮件模板库

状态：方案，尚未实现。按[业务实现计划标准](../BUSINESS_IMPLEMENTATION_PLAN_STANDARD.md)编写。
调研和代码核对日期：2026-12-20。代码状态以当天 `feat/personal-and-team-spaces` 工作区为准，其他会话仍在修改同一批文件，动手前请重新核对行号。

## 1. 结论

**做一个内置模板库：16 个原创的中英文模板。选一个，套上自己的品牌，就能用于群发、API 发信或收件箱回复。**

- **用户得到什么：** 第一次进来不用面对空白编辑器，选模板、改几个字、发测试、发送，全程不离开 Zmail。
- **为什么值得做：** 发送能力已经齐了，缺的是起点。现在只有空白和 3 个通用起始模板，事务模板连起始内容都没有，收件箱回复也用不了模板。
- **Zmail 的差异点：** 同一个模板库覆盖群发、API 和收件箱回复三种场景，中英文都是原生写法。我们查到的产品通常只覆盖其中一两种。这是根据第 3 节的公开页面得出的判断，不是完整的竞品测评。
- **第一期不改 API、不改契约、不加迁移，** 只改 `web/`。
- **第一期不做：** 团队共享品牌、图片上传、模板版本、用户投稿市场、AI 生成模板、打开和点击统计。

**首版成功信号：** 一个新团队从打开模板库到收到测试邮件，不需要写 HTML，也不需要离开控制台。Zmail 目前没有这条路径的产品统计，首版用第 13 节的验收走查判断，不为此新增埋点。

## 2. 现在有什么

### 2.1 能力清单

| 能力 | 现状 | 依据 |
|---|---|---|
| 变量 | 支持 `{{name}}` 和 `{{name\|默认值}}`。没有条件、循环。HTML 正文里的值始终转义 | [DELIVERY.md](../../contracts/mail/DELIVERY.md) 的 Templates；[template_render.go:30](../../api/internal/modules/mailbox/broadcast/template_render.go) |
| 变量上限 | 最多 100 个，每个值最多 2,000 字符，默认值最多 500 字符 | [template_render.go:10](../../api/internal/modules/mailbox/broadcast/template_render.go) |
| HTML | 支持手写 HTML，也支持可视化编辑。可视化编辑有 7 种内容块：标题、正文、按钮、图片、分隔线、空白、页脚 | [template-design.ts:16](../../web/src/features/mailbox/utils/template-design.ts) |
| 整体样式 | 只有 4 个颜色：背景、卡片、文字、按钮和链接。没有品牌设置，每个模板要单独调 | [template-design.ts:37](../../web/src/features/mailbox/utils/template-design.ts) |
| 图片 | 只能填公开的 `https://` 地址，不能上传。资产模块明确不提供公开资产和组织归属 | [ASSETS.md](../../contracts/ASSETS.md) |
| 起始模板 | 空白、欢迎、通知、简报 | [template-starters.ts](../../web/src/features/mailbox/utils/template-starters.ts) |
| 预览 | 浏览器内实时渲染，有 HTML 和纯文本两个标签。没有手机宽度和深色预览 | [template-preview.tsx](../../web/src/features/mailbox/components/templates/template-preview.tsx) |
| 预览里的图片 | **不显示。** 预览框的安全策略只允许 `data:` 图片，填好的 Logo 地址也看不到 | [mail-html-frame.tsx:12](../../web/src/features/mailbox/components/mail-html-frame.tsx) |
| 测试发送 | 普通模板可发给 1 到 5 个地址，用示例值渲染。它是一次真实发送，会占用发信额度 | [template_service.go:211](../../api/internal/modules/mailbox/template_service.go) |
| 模板数量 | 每个组织最多 200 个，名称不能重复 | [mailbox.go:30](../../api/internal/domain/mailbox.go) |
| 版本 | **没有版本，也没有冲突检测。** 两个人同时编辑，后保存的覆盖先保存的 | [template_repository.go:118](../../api/internal/modules/mailbox/broadcast/template_repository.go) |
| 已发内容 | 不受后续编辑影响：群发开始时复制模板，单封邮件保存渲染结果 | [DELIVERY.md](../../contracts/mail/DELIVERY.md) |

### 2.2 两种模板，用法不同

`kind` 在创建时确定，之后不能改。模板库必须在「使用模板」之前就决定它。

| | 普通模板 `standard` | 事务模板 `transactional` |
|---|---|---|
| 控制台入口 | 模板页 | 开发者页的模板标签 |
| 编辑器 | 可视化或 HTML | 只有 HTML 弹窗，没有可视化编辑 |
| 群发 | 可以 | 不可以，返回 `422 MAILBOX.TEMPLATE_KIND_MISMATCH` |
| API 发信 | `POST /v1/outbound-mail-messages`，传 `template: { id, variables }` | `POST /v1/transactional-messages`，或用 `POST /v1/emails`，按 `key` 指定模板 |
| 测试发送 | `POST /v1/mail-templates/{id}/tests` | `POST /v1/transactional-test-sends` |
| 额外要求 | 无 | 已验证的发信域名、`key`、变量声明；实例要开启事务邮件 |
| 谁能写 | 有 `templates` 权限的成员 | 所有者、管理员，或域名在授权范围内的开发者 |

### 2.3 收件箱和写信

- 新邮件可以选模板，回复和转发不行：[compose-content-fields.tsx:101](../../web/src/features/mailbox/components/compose-content-fields.tsx) 用 `!isReplyOrForward` 隐藏了选择器。
- 收件箱的快捷回复是纯文本框，只有 AI 草稿，没有常用回复：[inline-quick-reply.tsx](../../web/src/features/mailbox/components/inline-quick-reply.tsx)。
- 个人空间的菜单没有模板页，模板页属于团队页面：[personal-and-team-spaces.plan.md](personal-and-team-spaces.plan.md)。

### 2.4 核对时发现的两处问题

这两处不在本方案范围内，只记录下来，建议上线前单独处理。两处都来自读代码，没有实际复现。

1. **只有群发权限的成员可能无法保存「直接写」的群发。** 编辑器会先把正文存成模板（[use-broadcast-editor.ts:174](../../web/src/features/mailbox/components/broadcasts/use-broadcast-editor.ts)），而写模板需要 `templates` 权限。
2. **群发的发送权限前后不一致。** 契约允许有 `broadcasts` 权限的成员发送，但编辑器只对所有者和管理员显示发送按钮（[broadcast-editor.tsx:148](../../web/src/features/mailbox/components/broadcasts/broadcast-editor.tsx)）。

## 3. 市场怎么做

标注说明：「已读」表示读到了原页面；「搜索摘要」表示原页面没能打开或内容不全，只看到搜索结果的摘要，可信度较低。

### 3.1 各家的模板库

| 产品 | 提供什么 | 从选择到发送 | 证据 |
|---|---|---|---|
| React Email | 23 个：5 个官方，18 个社区。社区模板按品牌和用途命名，如登录码、收据、欢迎 | 页面没写发送流程，面向写代码的人 | [模板页](https://react.email/templates)，已读 |
| Resend | 文档列出的用途：登录验证、新用户引导、电商、通知、自动化 | 创建 → 发布 → 用模板 ID 和变量发送 | [模板文档](https://resend.com/docs/dashboard/templates/introduction)，已读。模板库页面要登录，未能核实 |
| Loops | 32 个。筛选项：全部、SaaS、简报、功能、事务、公告 | 侧边栏选模板 → 替换文字、链接、图片 → 给自己发测试 | [模板页](https://loops.so/templates)、[使用文档](https://loops.so/docs/creating-emails/using-templates)，已读 |
| Postmark | 10 个事务模板：欢迎、重置密码、重置密码帮助、收据、发票、催款、评论通知、试用即将到期、试用已到期、邀请用户 | 页面没写 | [模板页](https://postmarkapp.com/transactional-email-templates)、[仓库](https://github.com/ActiveCampaign/postmark-templates)，已读 |
| Mailchimp | 可按类别、类型、风格、行业筛选。品牌套件保存 Logo、字体、颜色和按钮样式，开启后直接用你的品牌预览所有模板 | 浏览 → 放大预览 → 选用。品牌模板需要付费档 | [模板类型](https://mailchimp.com/help/types-of-templates/)、[品牌套件](https://mailchimp.com/help/use-brand-kit-creative-assistant/)，已读 |
| Brevo | 约 40 个响应式模板，有品牌素材库 | 选模板 → 编辑 → 预览和测试 → 发送 | [功能页](https://www.brevo.com/features/email-templates/)、[测试说明](https://help.brevo.com/hc/en-us/articles/4741964626066-Preview-and-test-your-email)，搜索摘要 |
| Customer.io | Design Studio 提供可视化和代码编辑、全局样式。没有找到公开的模板库页面 | 编辑 → 用样本用户检查变量 → 发测试 | [邮件入门](https://docs.customer.io/journeys/2-email-basics/)，已读；其余为搜索摘要 |
| Stripo | 页面标称 1690+ 个。按类型、行业、季节、功能、集成筛选 | 选模板 → 改 → 预览和测试 → **导出**到其他发信平台 | [模板页](https://stripo.email/templates/)，已读 |

### 3.2 回复场景

| 产品 | 做法 | 证据 |
|---|---|---|
| Gmail | 先在高级设置里开启，再从写信窗口插入。只支持电脑端 | [帮助](https://support.google.com/mail/answer/14864208?hl=en)，已读 |
| Front | 模板分私有和共享，两者不能互转。所有套餐可用 | [帮助](https://help.front.com/t/63244r)，已读 |
| Help Scout | 常用回复支持变量和默认值，例如客户没有名字时用 “there” | [变量说明](https://docs.helpscout.com/article/468-variables)，已读 |

### 3.3 中文市场

| 来源 | 发现 | 证据 |
|---|---|---|
| 阿里云邮件推送 | 分触发邮件（注册、交易、验证、告警）和批量邮件（推广、资讯）。控制台批量发送必须用模板，模板要审核，通常 1 到 3 个工作日。文档没有提到预置模板 | [邮件类型](https://help.aliyun.com/zh/direct-mail/getting-started/email-types-supported-by-directmail)、[新建模板](https://help.aliyun.com/zh/direct-mail/user-guide/create-email-templates)、[常见问题](https://help.aliyun.com/zh/direct-mail/template-faqs)，已读 |
| 腾讯云邮件推送 | 变量写作 `{{变量名}}`，模板要审核通过才能用 | [API 文档](https://cloud.tencent.com/document/api/1288/51042)，搜索摘要 |
| Zoho 中国 | 列出的场景：客户服务反馈、销售推广、团队通知、求职与招聘、业务合作提案 | [文章](https://www.zoho.com.cn/mail/articles/moban.html)，已读 |
| EngageLab | 提供招聘、跟进、活动邀请、培训通知、客户反馈、促销等模板 | [招聘模板](https://www.engagelab.com/zh_CN/email-template/recruiting-email-templates)，已读 |

没能核实的：SendCloud（页面 404）、腾讯企业邮（页面乱码）。「放假通知」是根据中文团队的通知场景作出的产品判断，没有找到使用量数据。

### 3.4 团队真正在发什么

没有找到可信的跨行业使用量排名，下面按「多个来源都出现」归纳，不代表发送量排序。

| 类别 | 常见内容 | 出现在 | 首批收录 |
|---|---|---|---|
| 账号和安全 | 验证码、重置密码、邀请、登录提醒 | React Email、Postmark、阿里云 | 4 个 |
| 付款和试用 | 收据、付款失败、试用到期 | Postmark、Loops | 3 个 |
| 用户引导和产品动态 | 欢迎、新功能、简报 | Loops、Mailchimp、React Email | 3 个 |
| 通知和活动 | 活动邀请、维护公告、公司通知 | Stripo、EngageLab、Zoho | 3 个 |
| 日常回复 | 客服确认、销售跟进、面试邀请 | Help Scout、Zoho、EngageLab | 3 个 |

### 3.5 对设计的启发

1. **少而准。** 多数事务和 SaaS 模板库在 10 到 40 个之间。上千个是设计平台的做法，不适合我们。
2. **用真实品牌预览。** Mailchimp 把它放在付费档，我们免费提供，而且在选之前就能看到。
3. **选完不能断。** Stripo 选完要导出到别处发，Zmail 可以直接发。
4. **测试是默认步骤。** Loops、Brevo、Customer.io 和 Stripo 都把测试放在正式发送之前。
5. **回复模板不该要求先设置。** Gmail 需要先去高级设置开启，我们直接放在回复框里。

### 3.6 许可和合规

| 来源 | 许可 | 我们怎么做 |
|---|---|---|
| React Email | MIT（[许可文件](https://github.com/resend/react-email/blob/canary/LICENSE.md)） | 不复制 |
| Postmark 模板 | 仓库标注 MIT | 不复制 |
| Stripo | 模板归 Stripo 所有，禁止转售（[条款 2.2](https://stripo.email/terms-of-use/)） | 不能进入开源仓库 |
| Loops、Mailchimp、Brevo、Customer.io | 读到的页面没写模板许可 | 按不可复制处理 |

**规则：** 16 个模板的文字和结构全部自写，只用 Zmail 现有的内容块渲染，不引入第三方模板、图片、图标或字体。即使许可允许，也不复制 MIT 模板，这样仓库不需要增加第三方声明。

合规要点（产品设计依据，不是法律意见）：

- **美国：** 商业邮件要有有效的实体邮寄地址和清楚的退订方式；事务类邮件豁免大部分要求（[FTC 指南](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)）。所以品牌设置里加可选的「公司地址」，只出现在群发模板的页脚。
- **中国：** 商业广告邮件要事先取得明确同意，标题最前面注明「广告」或「AD」，并提供 30 日内有效的拒收联系方式（[《互联网电子邮件服务管理办法》](https://ocac.pku.edu.cn/gzzd/gjzcfg/121574.htm)第十三、十四条）。是否属于广告由发送者判断，所以我们只在群发模板的详情里提醒，不自动改标题。
- **Gmail：** 每天向 Gmail 发送超过 5,000 封的发件人，营销和订阅邮件必须支持一键退订（[发件人要求](https://support.google.com/a/answer/81126)）。Zmail 群发已自动加退订链接和相关邮件头，模板不用重复处理。

## 4. 首批 16 个模板

### 4.1 写作规则

- 文字全部原创。中文不是英文的直译，两种语言各自按习惯写。
- 一封邮件只说一件事，最多一个按钮。
- `[品牌]` / `[Brand]` 在点「使用模板」时换成品牌名，写进内容，不是变量。`{{…}}` 才是发送时填的变量。
- 有称呼的地方必须有默认值，联系人没有名字时也能正常阅读。
- 涉及密码、付款、登录的模板，链接必须由调用方提供，不给可误点的默认链接。
- 示例值只用 `example.com` 和明显虚构的内容。

### 4.2 总览

| # | 标识 | 英文名 | 中文名 | 分类 | 类型 | 群发 | API | 回复 |
|---|---|---|---|---|---|---|---|---|
| 1 | `signup-code` | Sign-up code | 注册验证码 | 账号 | 事务 | 否 | 是 | 否 |
| 2 | `password-reset` | Password reset | 重置密码 | 账号 | 事务 | 否 | 是 | 否 |
| 3 | `team-invitation` | Team invitation | 团队邀请 | 账号 | 事务 | 否 | 是 | 否 |
| 4 | `new-sign-in` | New sign-in alert | 新登录提醒 | 账号 | 事务 | 否 | 是 | 否 |
| 5 | `payment-receipt` | Payment receipt | 付款收据 | 付款 | 事务 | 否 | 是 | 否 |
| 6 | `payment-failed` | Payment failed | 付款失败 | 付款 | 事务 | 否 | 是 | 否 |
| 7 | `trial-ending` | Trial ending | 试用即将到期 | 付款 | 事务 | 否 | 是 | 否 |
| 8 | `welcome` | Welcome | 欢迎新用户 | 产品动态 | 普通 | 是 | 是 | 否 |
| 9 | `product-update` | Product update | 新功能上线 | 产品动态 | 普通 | 是 | 是 | 否 |
| 10 | `newsletter` | Newsletter | 月度简报 | 产品动态 | 普通 | 是 | 是 | 否 |
| 11 | `event-invitation` | Event invitation | 活动邀请 | 通知 | 普通 | 是 | 是 | 否 |
| 12 | `maintenance-notice` | Maintenance notice | 系统维护通知 | 通知 | 普通 | 是 | 是 | 否 |
| 13 | `holiday-notice` | Holiday notice | 放假通知 | 通知 | 普通 | 是 | 是 | 否 |
| 14 | `support-received` | Support request received | 已收到你的问题 | 回复 | 普通 | 否 | 是 | 是 |
| 15 | `quote-follow-up` | Quote follow-up | 报价跟进 | 回复 | 普通 | 否 | 是 | 是 |
| 16 | `interview-invitation` | Interview invitation | 面试邀请 | 回复 | 普通 | 否 | 是 | 是 |

「回复」类模板技术上也能群发，但它们是一对一的内容，所以界面不提供群发入口。

### 4.3 事务模板正文

变量标注：**密** = 保密，日志中遮盖；**必** = 必填；其余为可选，括号里是默认值。

**1. 注册验证码 `signup-code`** · 用途：注册或登录时确认邮箱。变量：`code`（密、必）、`minutes`（10）

| | English | 中文 |
|---|---|---|
| 主题 | Your [Brand] code | [品牌] 验证码 |
| 标题 | Confirm your email | 确认你的邮箱 |
| 正文 | Enter this code to continue:<br>**{{code}}**<br>It works for {{minutes\|10}} minutes. | 请输入以下验证码继续：<br>**{{code}}**<br>{{minutes\|10}} 分钟内有效。 |
| 按钮 | 无 | 无 |
| 页脚 | Did not ask for this? You can ignore this email. Never share the code. | 如果不是你本人操作，忽略这封邮件即可。请不要把验证码告诉任何人。 |

主题不放验证码，避免它出现在锁屏通知和日志标题里。

**2. 重置密码 `password-reset`** · 用途：用户申请重设密码。变量：`reset_url`（密、必）、`minutes`（30）

| | English | 中文 |
|---|---|---|
| 主题 | Reset your [Brand] password | 重置你的 [品牌] 密码 |
| 标题 | Choose a new password | 设置新密码 |
| 正文 | We received a request to reset your password. The link below works for {{minutes\|30}} minutes. | 我们收到了重置密码的申请。下面的链接 {{minutes\|30}} 分钟内有效。 |
| 按钮 | Reset password → `{{reset_url}}` | 重置密码 → `{{reset_url}}` |
| 页脚 | If you did not ask for this, your password stays the same and you can ignore this email. | 如果不是你申请的，密码不会改变，忽略这封邮件即可。 |

**3. 团队邀请 `team-invitation`** · 用途：邀请同事加入产品中的团队。变量：`inviter`（必）、`team`（必）、`invite_url`（密、必）

| | English | 中文 |
|---|---|---|
| 主题 | {{inviter}} invited you to {{team}} | {{inviter}} 邀请你加入 {{team}} |
| 标题 | Join {{team}} on [Brand] | 加入 [品牌] 上的 {{team}} |
| 正文 | {{inviter}} would like to work with you in {{team}}. Accept the invitation to get access. | {{inviter}} 邀请你加入 {{team}}，接受邀请后就可以开始协作。 |
| 按钮 | Accept invitation → `{{invite_url}}` | 接受邀请 → `{{invite_url}}` |
| 页脚 | Not expecting this? You can ignore this email and nothing will happen. | 如果你不认识对方，忽略这封邮件即可，不会有任何影响。 |

**4. 新登录提醒 `new-sign-in`** · 用途：新设备登录后提醒本人。变量：`device`（必）、`location`（Unknown / 未知）、`signed_in_at`（必）、`secure_url`（必）

| | English | 中文 |
|---|---|---|
| 主题 | New sign-in to your [Brand] account | 你的 [品牌] 账号有新的登录 |
| 标题 | Was this you? | 这是你本人登录的吗？ |
| 正文 | Device: {{device}}<br>Location: {{location\|Unknown}}<br>Time: {{signed_in_at}}<br><br>If this was you, there is nothing to do. | 设备：{{device}}<br>地点：{{location\|未知}}<br>时间：{{signed_in_at}}<br><br>如果是你本人，无需任何操作。 |
| 按钮 | Secure my account → `{{secure_url}}` | 保护我的账号 → `{{secure_url}}` |
| 页脚 | Use the button only if you do not recognize this sign-in. | 只有当你不认识这次登录时，才需要点上面的按钮。 |

**5. 付款收据 `payment-receipt`** · 用途：付款成功后的凭证。变量：`amount`（必）、`order_number`（必）、`paid_at`（必）、`receipt_url`（必）、`first_name`（there / 你好）

| | English | 中文 |
|---|---|---|
| 主题 | Your [Brand] receipt, {{order_number}} | [品牌] 付款收据 {{order_number}} |
| 标题 | Payment received | 付款成功 |
| 正文 | Hi {{first_name\|there}},<br>Thank you. We received your payment.<br><br>Amount: **{{amount}}**<br>Order: {{order_number}}<br>Date: {{paid_at}} | {{first_name\|你好}}：<br>感谢付款，我们已经收到。<br><br>金额：**{{amount}}**<br>订单号：{{order_number}}<br>付款时间：{{paid_at}} |
| 按钮 | View receipt → `{{receipt_url}}` | 查看收据 → `{{receipt_url}}` |
| 页脚 | Questions about this payment? Contact the [Brand] team. | 对这笔付款有疑问？请联系 [品牌]。 |

中文版详情注明「收据不能代替发票」。金额由调用方传入带币种的完整文字，例如 `US$29.00`、`¥199.00`，模板不做计算。

**6. 付款失败 `payment-failed`** · 用途：续费扣款失败后提醒。变量：`amount`（必）、`retry_date`（必）、`update_url`（必）、`first_name`（there / 你好）

| | English | 中文 |
|---|---|---|
| 主题 | We could not take your [Brand] payment | [品牌] 扣款未成功 |
| 标题 | Please check your payment method | 请检查付款方式 |
| 正文 | Hi {{first_name\|there}},<br>Your payment of {{amount}} did not go through. We will try again on {{retry_date}}. Updating your payment method before then avoids an interruption. | {{first_name\|你好}}：<br>{{amount}} 的付款没有成功，我们会在 {{retry_date}} 再次扣款。在那之前更新付款方式，服务就不会中断。 |
| 按钮 | Update payment method → `{{update_url}}` | 更新付款方式 → `{{update_url}}` |
| 页脚 | Already updated it? No further action is needed. | 如果已经更新过，无需再操作。 |

**7. 试用即将到期 `trial-ending`** · 用途：试用结束前的提醒。变量：`plan`（必）、`trial_end_date`（必）、`upgrade_url`（必）、`first_name`（there / 你好）

| | English | 中文 |
|---|---|---|
| 主题 | Your [Brand] trial ends on {{trial_end_date}} | 你的 [品牌] 试用将于 {{trial_end_date}} 结束 |
| 标题 | Your trial is almost over | 试用快结束了 |
| 正文 | Hi {{first_name\|there}},<br>Your {{plan}} trial ends on {{trial_end_date}}. Choose a plan before then to keep using it. | {{first_name\|你好}}：<br>{{plan}} 的试用将于 {{trial_end_date}} 结束。在那之前选择套餐，就可以继续使用。 |
| 按钮 | Choose a plan → `{{upgrade_url}}` | 选择套餐 → `{{upgrade_url}}` |
| 页脚 | If you do not want to continue, you can let the trial end. | 如果不打算继续，等试用自然结束即可。 |

只写事实。如果改成带折扣的促销内容，它可能变成营销邮件，应改用普通模板并通过群发发送。

### 4.4 群发模板正文

群发时，`first_name` 等联系人字段自动填入，其余变量在群发编辑页填写一次。退订链接由 Zmail 自动追加，模板正文不写。以下 6 个模板的页脚都是「[品牌] · [公司地址]」，没填地址时只显示品牌名。

**8. 欢迎新用户 `welcome`** · 用途：注册或导入后的第一封介绍邮件。变量：`first_name`（there / 你好）、`action_url`（必）

| | English | 中文 |
|---|---|---|
| 主题 | Welcome to [Brand] | 欢迎使用 [品牌] |
| 标题 | Good to have you here | 很高兴认识你 |
| 正文 | Hi {{first_name\|there}},<br>Thanks for joining [Brand]. Most people begin with one small step, and it takes about five minutes.<br><br>If you get stuck, contact us. A person will read it. | {{first_name\|你好}}：<br>感谢选择 [品牌]。建议先完成第一步设置，大约需要五分钟。<br><br>遇到问题随时联系我们，会有真人看到。 |
| 按钮 | Take the first step → `{{action_url}}` | 开始第一步 → `{{action_url}}` |

**9. 新功能上线 `product-update`** · 用途：告诉用户一项新功能。变量：`feature`（必）、`summary`（必）、`action_url`（必）、`first_name`

| | English | 中文 |
|---|---|---|
| 主题 | New in [Brand]: {{feature}} | [品牌] 新功能：{{feature}} |
| 标题 | {{feature}} is here | {{feature}}上线了 |
| 正文 | Hi {{first_name\|there}},<br>{{summary}}<br><br>It is available now, with nothing to install. | {{first_name\|你好}}：<br>{{summary}}<br><br>现在就能用，不需要安装任何东西。 |
| 按钮 | See how it works → `{{action_url}}` | 看看怎么用 → `{{action_url}}` |

**10. 月度简报 `newsletter`** · 用途：定期汇总。变量：`issue_title`（必）、`intro`（必）、`story_1`（必）、`story_2`（必）、`action_url`（必）、`first_name`

| | English | 中文 |
|---|---|---|
| 主题 | {{issue_title}} | {{issue_title}} |
| 标题 | {{issue_title}} | {{issue_title}} |
| 正文 | Hi {{first_name\|there}},<br>{{intro}}<br><br>**First up**<br>{{story_1}}<br><br>**Also worth knowing**<br>{{story_2}} | {{first_name\|你好}}：<br>{{intro}}<br><br>**本期重点**<br>{{story_1}}<br><br>**还有这些**<br>{{story_2}} |
| 按钮 | Read the full issue → `{{action_url}}` | 阅读全文 → `{{action_url}}` |

**11. 活动邀请 `event-invitation`** · 用途：线上或线下活动。变量：`event_name`（必）、`event_time`（必）、`event_place`（必）、`summary`（必）、`register_url`（必）、`first_name`

| | English | 中文 |
|---|---|---|
| 主题 | You are invited: {{event_name}} | 邀请你参加：{{event_name}} |
| 标题 | {{event_name}} | {{event_name}} |
| 正文 | Hi {{first_name\|there}},<br>{{summary}}<br><br>When: {{event_time}}<br>Where: {{event_place}} | {{first_name\|你好}}：<br>{{summary}}<br><br>时间：{{event_time}}<br>地点：{{event_place}} |
| 按钮 | Save my place → `{{register_url}}` | 我要报名 → `{{register_url}}` |

**12. 系统维护通知 `maintenance-notice`** · 用途：计划内的停机或变更。变量：`start_time`（必）、`end_time`（必）、`impact`（必）、`status_url`（必）、`first_name`

| | English | 中文 |
|---|---|---|
| 主题 | [Brand] maintenance on {{start_time}} | [品牌] 将于 {{start_time}} 维护 |
| 标题 | Planned maintenance | 系统维护通知 |
| 正文 | Hi {{first_name\|there}},<br>We will carry out planned maintenance.<br><br>Starts: {{start_time}}<br>Ends: {{end_time}}<br>What to expect: {{impact}} | {{first_name\|你好}}：<br>我们将进行计划内的系统维护。<br><br>开始：{{start_time}}<br>结束：{{end_time}}<br>影响：{{impact}} |
| 按钮 | Check status → `{{status_url}}` | 查看状态 → `{{status_url}}` |

时间由填写者带上时区，例如 `Dec 24, 22:00 UTC`。

**13. 放假通知 `holiday-notice`** · 用途：告知客户或同事放假安排。变量：`holiday`（必）、`start_date`（必）、`return_date`（必）、`contact`（必）、`first_name`

| | English | 中文 |
|---|---|---|
| 主题 | [Brand] {{holiday}} hours | [品牌] {{holiday}}放假安排 |
| 标题 | Our {{holiday}} schedule | {{holiday}}放假安排 |
| 正文 | Hi {{first_name\|there}},<br>We will be closed from {{start_date}} and back on {{return_date}}. Replies may be slower during this time.<br><br>For anything urgent: {{contact}} | {{first_name\|你好}}：<br>我们将于 {{start_date}} 开始放假，{{return_date}} 恢复上班。期间回复可能较慢，敬请谅解。<br><br>紧急事项请联系：{{contact}}<br><br>祝节日愉快！ |
| 按钮 | 无 | 无 |

### 4.5 回复模板正文

回复只有纯文本。`first_name` 取对方显示名，没有显示名时用默认称呼。其他变量插入后显示为方括号提示，例如 `[报价单号]`，由用户填写。存成普通模板时，同一内容生成可视化设计，方括号内容变回变量。

**14. 已收到你的问题 `support-received`** · 变量：`topic`、`reply_by`、`first_name`

- 主题（仅存成模板时使用）：We received your request / 我们收到了你的问题
- English: Hi {{first_name|there}}, thanks for getting in touch about {{topic}}. I am looking into it and will reply by {{reply_by}}. If you have a screenshot or an error message, sending it now will help. [Brand]
- 中文：{{first_name|你好}}：感谢反馈，{{topic}}的问题已经收到。我正在查看，会在 {{reply_by}} 前回复你。如果有截图或报错信息，可以直接回复这封邮件发给我。[品牌]

**15. 报价跟进 `quote-follow-up`** · 变量：`quote_number`、`valid_until`、`first_name`

- 主题：Following up on quote {{quote_number}} / 关于报价单 {{quote_number}}
- English: Hi {{first_name|there}}, I wanted to check whether you had any questions about quote {{quote_number}}. It is valid until {{valid_until}}. If the scope or quantity has changed, tell me what you need and I will update it. [Brand]
- 中文：{{first_name|你好}}：想确认一下报价单 {{quote_number}} 是否有需要说明的地方。报价有效期到 {{valid_until}}。如果数量或需求有变化，告诉我，我来更新报价。[品牌]

**16. 面试邀请 `interview-invitation`** · 变量：`position`、`interview_time`、`interview_place`、`first_name`

- 主题：Interview for {{position}} at [Brand] / [品牌] {{position}}面试邀请
- English: Hi {{first_name|there}}, thank you for applying for the {{position}} role. We would like to invite you to an interview. Time: {{interview_time}}. Place or link: {{interview_place}}. Please reply to confirm, or suggest another time if this does not suit you. [Brand]
- 中文：{{first_name|你好}}：感谢投递{{position}}岗位，我们想邀请你参加面试。时间：{{interview_time}}。地点或会议链接：{{interview_place}}。请回复确认；如果时间不方便，也可以告诉我其他合适的时间。[品牌]

## 5. 角色和入口

| 角色 | 目标 | 能看 | 能做 | 被拒绝时 |
|---|---|---|---|---|
| 所有者、管理员 | 准备群发和接入 API | 全部模板 | 全部操作 | 不适用 |
| 有 `templates` 权限的成员（默认有） | 准备模板、测试 | 全部模板 | 保存普通模板；测试发送需要该邮箱的 `send` 权限 | 事务模板显示说明，`403 PERMISSION.DENIED` |
| 开发者 | 接入 API | 全部模板（需同时有 `templates` 权限进入模板页） | 创建授权域名内的事务模板 | `403 DEVELOPER.DOMAIN_NOT_ALLOWED` |
| 没有 `templates` 权限的成员 | 回复邮件 | 回复框里的 3 个内置回复 | 插入并发送，需要邮箱的 `send` 权限 | 模板页显示现有的无权限说明 |
| 个人空间用户 | 回复邮件 | 回复框里的 3 个内置回复 | 插入并发送 | 没有模板页入口 |

界面上的隐藏只为体验，权限始终由 API 决定。

## 6. 端到端流程

### 6.1 从模板到群发

1. 进入模板页，点「浏览模板库」，选「新功能上线」。
2. 第一次使用时填写品牌，预览立即更新。
3. 点「使用模板」。打开编辑器，内容已填好，**此时还没有保存**。
4. 修改后点「发送测试」。系统先保存，再打开测试弹窗，这是编辑器现有的行为。
5. 点「用于群发」，跳到群发编辑页，模板已选中。填写共享变量，选名单，发送或定时。

失败恢复：名称重复时编辑器自动换成「新功能上线 2」；达到 200 个上限时提示删除旧模板，编辑内容保留；缺少变量时群发保持草稿。

### 6.2 从模板到 API

1. 选「注册验证码」，点「用于 API」。
2. 跳到开发者页的模板标签，新建弹窗已填好名称、`key`、主题、HTML、文本和变量声明。
3. 用户选择已验证的发信域名并保存。没有域名时，弹窗显示现有的「去连接域名」提示。
4. 在开发者页发送测试，复制现有的代码示例。

弹窗目前会在会话存储里保留未完成的草稿。如果已有草稿，先询问再替换，不能静默覆盖。

### 6.3 在收件箱里快捷回复

1. 打开邮件，点「回复」，再点「常用回复」。
2. 选「已收到你的问题」。内容插入到光标处，不覆盖已输入的文字，并选中第一个方括号提示。
3. 填好后发送。仍有内置提示没填时，先弹窗确认。
4. 走现有的发送接口，契约不变。

### 6.4 记录和副作用

「使用模板」只改浏览器里的草稿，没有新记录、事件、队列或定时任务。只有保存、测试、群发、回复这些现有操作会写数据，它们的事务、幂等和重试规则都不变。

## 7. 界面和文案

文案按「English / 中文」给出，直接放入语言文件。

### 7.1 模板页（改动）

- 列表页右上角两个按钮：主按钮「Browse templates / 浏览模板库」，次按钮「New template / 新建模板」。
- 没有模板时，主操作是浏览模板库：

| 位置 | English | 中文 |
|---|---|---|
| 标题 | No templates yet | 还没有模板 |
| 说明 | Start from a ready-made email, or write your own. | 从现成的邮件开始，或者自己写。 |
| 主按钮 | Browse templates | 浏览模板库 |
| 次按钮 | Start blank | 从空白开始 |

编辑器里原来的「从这里开始」一行移除，由模板库代替。「新建模板」直接打开空白编辑器。

### 7.2 模板库

地址：`/console/mail-templates?view=gallery`，可带 `category` 和 `lang`。刷新、后退、分享链接都保持当前状态，`org` 参数不受影响。

布局：标题 → 品牌条 → 分类、语言、搜索 → 卡片网格（手机 1 列，平板 2 列，桌面 3 列）。

| 元素 | English | 中文 |
|---|---|---|
| 返回 | Back to templates | 返回模板列表 |
| 标题 | Template library | 模板库 |
| 说明 | Pick an email, make it yours, and send it. | 选一封邮件，改成你的，然后发送。 |
| 分类 | All · Account · Billing · Product news · Notices · Replies | 全部 · 账号 · 付款 · 产品动态 · 通知 · 回复 |
| 搜索 | Search the library | 搜索模板库 |
| 语言 | Template language: English · 中文 | 模板语言：English · 中文 |
| 用途标记 | Broadcast · API · Reply | 群发 · API · 回复 |
| 卡片读屏名称 | Preview {name} | 预览{name} |
| 无结果 | No templates match. | 没有符合条件的模板。 |
| 无结果按钮 | Clear filters | 清除筛选 |

- 模板语言默认跟随界面语言，可单独切换。中文团队给海外客户写信时，不用改整个界面的语言。
- 搜索匹配名称、用途和主题，两种语言都能搜到。输入时立即过滤。
- 卡片显示小样、名称、一句用途和用途标记，整张卡片可点。小样用普通页面元素画，不为每张卡片创建 iframe。
- 只有分类筛选，不加行业、季节、风格。16 个模板不需要更多层级。

### 7.3 品牌设置

未设置时，品牌条显示提示；设置后显示颜色点、名称和「编辑」。点开是弹窗，手机上占满屏幕。

| 元素 | English | 中文 |
|---|---|---|
| 未设置提示 | Add your brand to see every template in your style. | 填写品牌信息，所有模板都会换成你的样式。 |
| 按钮 | Set up brand / Edit brand | 设置品牌 / 编辑品牌 |
| 弹窗标题 | Your brand | 你的品牌 |
| 名称 | Brand name | 品牌名称 |
| Logo | Logo address (optional) | Logo 地址（可选） |
| Logo 提示 | A public https:// image. Without one, the brand name is shown. | 公开的 https:// 图片地址。不填则显示品牌名称。 |
| 颜色 | Button color | 按钮颜色 |
| 地址 | Company address (optional) | 公司地址（可选） |
| 地址提示 | Shown at the bottom of broadcast emails. Some countries require it. | 显示在群发邮件底部，部分国家和地区要求填写。 |
| 保存范围 | Saved in this browser for this team. Templates you already saved do not change. | 保存在当前浏览器，仅用于这个团队。已保存的模板不会改变。 |
| 保存 | Save brand | 保存品牌 |
| 已保存 | Brand saved | 品牌已保存 |
| 名称为空 | Enter a brand name. | 请填写品牌名称。 |
| 地址格式错误 | Use an address that starts with https:// | 请使用以 https:// 开头的地址。 |
| 图片加载失败 | This image did not load. Check the address. | 图片无法加载，请检查地址。 |
| 浏览器不能保存 | Your browser could not save this. It will be used until you close this page. | 浏览器无法保存，这次的设置会用到你关闭页面为止。 |

- 名称默认填团队名，颜色默认是现有的 `#2563eb`。
- 图片加载失败只提醒，不阻止保存。
- 按钮文字自动选黑或白，沿用现有的对比度计算。

### 7.4 预览

地址增加 `template=<标识>`。桌面为大弹窗，左侧预览，右侧信息和操作；手机为全屏页，操作固定在底部。

| 元素 | English | 中文 |
|---|---|---|
| 设备 | Desktop · Phone | 桌面 · 手机 |
| 深色 | Dark preview | 深色预览 |
| 深色说明 | An approximation. Mail apps darken emails in different ways. | 仅供参考，不同邮件客户端的深色效果不一样。 |
| 主题 | Subject | 主题 |
| 变量标题 | Filled in when you send | 发送时填写 |
| 变量说明 | Contact names are filled in for you. | 联系人姓名会自动填入。 |
| 主按钮（普通） | Use template | 使用模板 |
| 主按钮（事务） | Use with the API | 用于 API |
| 群发提醒 | Sending ads? Make sure recipients agreed to receive them, and follow the subject rules where they live. In mainland China, start the subject with “AD” or “广告”. | 发送广告前，请确认对方同意接收，并遵守当地的标题要求。在中国大陆，标题最前面需注明「广告」或「AD」。 |
| 事务说明 | For mail your app sends, such as codes and receipts. Needs a verified domain. | 用于你的应用自动发送的邮件，例如验证码和收据。需要已验证的域名。 |
| 回复说明 | Also in your inbox: open an email, choose Reply, then Saved replies. | 收件箱里也能用：打开邮件，点「回复」，再点「常用回复」。 |
| 上一个、下一个 | Previous template / Next template | 上一个模板 / 下一个模板 |
| 未知标识 | This template is not in the library. | 模板库里没有这个模板。 |

- 桌面宽度 600px，手机宽度 375px。桌面空间不足时容器内横向滚动，整页不横向滚动。
- 深色预览只改变预览的背景、卡片和文字颜色，**不改变发送的内容**。
- 变量用示例值显示。Logo 在预览里要能看到，见 10.2。
- 关闭弹窗后焦点回到原来的卡片，Esc 可关闭，左右方向键切换模板（焦点在输入框时除外）。

### 7.5 编辑

沿用现有编辑器，改动如下：

| 元素 | English | 中文 |
|---|---|---|
| 来自模板库的提示 | Started from “{name}”. Nothing is saved yet. | 内容来自「{name}」，尚未保存。 |
| 下一步按钮（已保存且有群发权限） | Use in a broadcast | 用于群发 |
| 名称冲突 | There is already a template with this name. We suggested another one. | 已有同名模板，我们换了一个名称。 |
| 数量上限 | This team has 200 templates. Delete one you no longer use, then save again. | 这个团队已有 200 个模板。删除一个不用的，再重新保存。 |

- 名称默认是模板名。已有同名时加序号，从 2 开始。列表还没加载完时直接用原名，由保存时的冲突提示兜底。
- 未保存时离开，使用现有的「放弃未保存的修改？」弹窗。
- 回复类模板的编辑器不显示「用于群发」。

### 7.6 测试发送

沿用现有弹窗，只做两处调整：

| 元素 | English | 中文 |
|---|---|---|
| 收件人默认值 | 当前登录用户的邮箱 | 同左 |
| 说明 | Sends a real email with the sample values. It counts toward your sending limit. | 用示例值发送一封真实邮件，会计入发信额度。 |

没有可用发件邮箱时，保留现有提示，并加「Create a mailbox / 创建邮箱」链接，只对所有者和管理员显示；成员看到「Ask an admin for a mailbox you can send from. / 请联系管理员分配可以发信的邮箱。」

### 7.7 发送

**群发：** 打开 `/console/mail-broadcasts?template=<id>`，进入新建页，内容来源为「用模板」，模板已选中。模板选择器下方加链接「Browse templates / 浏览模板库」。`template` 无效或模板已删除时，显示「This template is no longer available. Choose another one. / 这个模板已不可用，请另选一个。」，页面其余部分正常使用。

**API：** 普通模板保存后，编辑器的「更多」里提供「Copy API example / 复制 API 示例」，复制的内容如下（`from` 换成成员可用来发信的邮箱，`id` 换成实际模板 ID，密钥只用占位符）：

```json
{
  "from": "hello@mail.example.com",
  "to": ["recipient@example.com"],
  "template": { "id": 123, "variables": { "first_name": "Ann", "action_url": "https://example.com/start" } }
}
```

复制后提示「API example copied / API 示例已复制」。这个菜单只对有 `api_keys` 权限的成员显示。事务模板使用开发者页现有的示例。

**收件箱回复：** 在快捷回复的操作行加「Saved replies / 常用回复」。

| 元素 | English | 中文 |
|---|---|---|
| 分组 | Built in · Team templates | 内置 · 团队模板 |
| 搜索 | Search replies | 搜索回复 |
| 没有团队模板 | Save a template to see it here. | 保存模板后会显示在这里。 |
| 正在读取 | Loading reply… | 正在读取回复… |
| 读取失败 | Could not load this reply. Try again. | 读取失败，请重试。 |
| 没有纯文本 | This template has no plain text, so it cannot be used as a reply. | 这个模板没有纯文本内容，无法用于回复。 |
| 插入提示 | Reply inserted · Undo | 已插入回复 · 撤销 |
| 未填确认标题 | Some details are not filled in | 还有内容没填 |
| 未填确认说明 | Still in your reply: {items} | 回复里还有：{items} |
| 未填确认按钮 | Keep editing · Send anyway | 继续编辑 · 仍然发送 |

- 「继续编辑」是默认焦点，并选中第一个未填的提示。
- 没有 `templates` 权限时，只显示内置分组，不请求模板列表。
- 团队模板的列表接口不含正文，选中后再读取详情。读取期间输入框仍可编辑，内容插入到读取完成时的光标位置。
- 快捷键 `Cmd/Ctrl + Enter` 也要经过未填检查。
- 对方显示名为空或看起来是邮箱地址时，使用默认称呼。

### 7.8 各种状态汇总

| 状态 | 模板库和预览 | 编辑和发送 |
|---|---|---|
| 加载 | 模板内容是独立的代码块，首次打开时按需加载，显示 6 张骨架卡片 | 沿用现有骨架 |
| 空 | 筛选无结果时显示清除筛选。模板库本身不会为空 | 列表为空时引导到模板库 |
| 出错 | 「Could not open the library. Check your connection and try again. / 模板库打开失败，请检查网络后重试。」加「Try again / 重试」 | 沿用现有错误映射，编辑内容保留 |
| 没有 `templates` 权限 | 整页显示现有的无权限说明 | 同左 |
| 有 `templates`，但不能写事务模板 | 可以预览；「用于 API」换成说明：「Ask an admin or a developer on your team to add this one. / 请团队的管理员或开发者添加这个模板。」 | 不适用 |
| 没有 `broadcasts` 权限 | 正常 | 不显示「用于群发」 |
| 不能从任何邮箱发信 | 正常 | 可以保存，测试弹窗说明原因 |
| 群发未开启 | 正常 | 可以存草稿，沿用现有提示 |
| 事务邮件未开启 | 仍可创建模板 | 发送返回 `503 MAILBOX.TRANSACTIONAL_DISABLED`，沿用现有错误提示 |
| 个人空间 | 没有模板页，地址按现有规则跳回收件箱 | 回复框里有内置回复 |
| 切换团队 | 换成该团队的品牌；未保存的编辑先确认 | 同左 |
| 手机 | 单列卡片、全屏预览、底部固定操作，分类可横向滑动 | 编辑在上、预览在下 |
| 重复点击 | 不产生数据 | 保存期间按钮禁用 |

无障碍：分类用可聚焦的按钮组并标明选中状态；结果数量变化通过 `role="status"` 播报；颜色必须同时显示色值，不只靠颜色区分；手机触控目标不小于 44px。

## 8. 模块和数据

### 8.1 归属

| 模块 | 负责 | 不负责 |
|---|---|---|
| 内置模板目录（Web，新增） | 16 个模板的内容、分类、用途、变量声明、示例值 | 存储、发送 |
| 品牌套用（Web，新增） | 把品牌写入设计；当前浏览器的品牌偏好 | 修改已保存的模板 |
| 模板（API，不变） | 校验、存储、权限、上限、测试发送 | 认识模板库。API 不知道模板来自哪里 |
| 群发（API，不变） | 草稿、变量、复制模板、发送 | 同上 |
| 事务邮件（API，不变） | `key`、保密变量、域名、发送 | 同上 |

### 8.2 目录条目

```text
TemplateEntry
  slug            稳定标识，发布后不改
  category        account | billing | product | notice | reply
  kind            standard | transactional
  uses            broadcast | api | reply 的集合
  locales         en-US 和 zh-Hans 各一份：
    name, purpose, subject
    blocks        现有的 DesignBlock[]，文字中可含品牌标记
    samples       变量名 → 示例值
    prompts       变量名 → 回复里方括号中的提示
  definitions     变量名 → { secret, required }，仅事务模板
```

不变量，由单元测试保证：

- 标识唯一，两种语言的变量集合完全一致。
- 每个占位符都能被现有解析器接受，每个变量都有示例值。
- 事务模板的变量声明与内容完全匹配：保密变量必为必填，必填变量没有默认值，可选变量每处都有默认值。
- 群发模板不包含 `unsubscribe_url`，避免和自动追加的退订说明重复。
- 套用品牌后不残留品牌标记。品牌名中的 `{{`、Markdown 符号和换行要处理，不能变成变量、链接或格式。

**为什么内容不放进语言文件：** 模板语言可以和界面语言不同；语言文件会随页面整体下发，16 个双语模板会增加每个邮箱页面的体积。按钮、提示等界面文案仍放在 `mailbox` 语言文件。现有的文案检查脚本不扫描 `features/mailbox/utils`，所以这里不需要增加例外；需要在评审时明确接受这条边界。

### 8.3 品牌偏好

- 存在 `localStorage`，键为 `zmail.templateBrand.<organizationId>`，内容为 `{ version: 1, name, logoUrl, accent, address }`。
- 读取时逐项校验，损坏的数据当作未设置。
- 限制：名称 100 字符，地址 200 字符，Logo 2,000 字符，颜色为 6 位十六进制。
- 不含密钥，不进日志、不进地址栏。退出登录后仍保留，所以只存公开的品牌信息。

### 8.4 持久化、状态机、事务、异步任务

第一期都不涉及：没有新表、新状态、新事务或后台任务。现有模板的唯一名称、数量上限和组织隔离继续由 API 保证。

## 9. 第一期：现有 API 就能上线

### 9.1 范围

按顺序交付，每一步都能单独合并：

1. **目录和渲染：** 16 个模板、品牌套用、目录测试。
2. **模板库和编辑器：** 浏览、预览、品牌、使用模板、测试发送默认值、用于群发。普通模板可用。
3. **API 入口：** 事务模板预填到开发者弹窗，普通模板复制 API 示例。
4. **收件箱常用回复：** 内置回复和团队模板。

赶上线时，1 和 2 是必须的，3 和 4 可以紧接着发布，互不依赖，也可以并行。在第 3 步发布前，事务模板不显示「用于 API」，分类里暂时隐藏账号和付款。

### 9.2 使用的接口，全部不变

| 操作 | 接口 | 关键错误 |
|---|---|---|
| 列表，查重名 | `GET /v1/mail-templates?kind=standard` | `403 ORGANIZATION.FEATURE_NOT_GRANTED` |
| 读取回复正文 | `GET /v1/mail-templates/{id}` | `404 MAILBOX.TEMPLATE_NOT_FOUND` |
| 保存 | `POST`、`PUT /v1/mail-templates` | `409 MAILBOX.TEMPLATE_NAME_TAKEN`、`409 MAILBOX.TEMPLATE_KEY_TAKEN`、`409 MAILBOX.TEMPLATE_LIMIT_REACHED`、`422 MAILBOX.TEMPLATE_INVALID`、`422 MAILBOX.DOMAIN_NOT_VERIFIED` |
| 测试普通模板 | `POST /v1/mail-templates/{id}/tests` | `422 MAILBOX.MESSAGE_INVALID` |
| 测试事务模板 | `POST /v1/transactional-test-sends` | `429 COMMON.RATE_LIMITED`、`503 MAILBOX.TRANSACTIONAL_DISABLED` |
| 群发 | `POST /v1/mail-broadcasts`，再 `POST /v1/mail-broadcasts/{id}/sends` | `422 MAILBOX.TEMPLATE_VARIABLES_MISSING`、`503 MAILBOX.BROADCAST_DISABLED` |
| 回复 | 现有的控制台发送接口，发送纯文本 | 沿用现有处理 |

### 9.3 关键行为

```text
COMMAND use_gallery_template(slug, locale, brand, existing_names)   // 浏览器内
VALIDATE slug IN catalog ELSE 显示「模板库里没有这个模板」
LOAD entry FROM 内置模板目录 USING slug, locale
DERIVE design = 把 brand 写入 entry.blocks，并设置按钮颜色
IF brand.logoUrl 有效
  在开头加图片块：宽度 25%，说明文字为 brand.name
ELSE
  在开头加品牌名称文字
IF entry.kind == standard
  DERIVE name = entry.name，重名时加序号
  打开编辑器，草稿未保存
ELSE
  REQUIRE 当前成员可写事务模板 ELSE 显示说明
  IF 已有未完成的事务草稿 THEN 先确认再替换
  打开开发者弹窗，预填 key、HTML、文本、变量声明
RETURN 不写入任何服务器数据
```

```text
COMMAND insert_saved_reply(source, message, cursor)   // 浏览器内
LOAD text FROM 内置目录 或 GET /v1/mail-templates/{id}
REQUIRE text 不为空 ELSE 显示「没有纯文本内容」
DERIVE values.first_name = 发件人显示名，不可用时不传
渲染时：有值用值，有默认值用默认值，否则用 [提示]
在 cursor 处插入，保留已有内容，提供撤销
记录插入的提示，发送前检查正文是否仍包含
```

团队模板的变量没有提示文字时，用变量名，例如 `[order_number]`。

### 9.4 文件

**新增**（都在 `web/src/features/mailbox/` 下）

| 文件 | 内容 |
|---|---|
| `utils/template-gallery/types.ts` | 条目类型、分类、标识 |
| `utils/template-gallery/catalog.ts` | 分类、类型、用途、变量声明 |
| `utils/template-gallery/content-en-us.ts`、`content-zh-hans.ts` | 两种语言的内容，按需加载 |
| `utils/template-gallery/apply-brand.ts` | 品牌套用和深色预览颜色 |
| `utils/template-gallery/template-brand.ts` | 品牌偏好的读写和校验 |
| `utils/template-gallery/reply-text.ts` | 回复渲染、提示和未填检查 |
| `components/templates/template-gallery.tsx` | 模板库页 |
| `components/templates/gallery-card.tsx` | 卡片和小样 |
| `components/templates/gallery-preview.tsx` | 预览弹窗 |
| `components/templates/brand-dialog.tsx` | 品牌弹窗 |
| `components/saved-replies-menu.tsx` | 常用回复菜单 |

**修改**

| 文件 | 改动 |
|---|---|
| [mail-templates.tsx](../../web/src/features/mailbox/components/mail-templates.tsx) | 用地址参数切换模板库和预览，传入起始草稿 |
| [template-list.tsx](../../web/src/features/mailbox/components/templates/template-list.tsx) | 入口和空状态 |
| [template-editor.tsx](../../web/src/features/mailbox/components/templates/template-editor.tsx)、[use-template-editor.ts](../../web/src/features/mailbox/components/templates/use-template-editor.ts)、[template-draft.ts](../../web/src/features/mailbox/components/templates/template-draft.ts) | 接收起始草稿，移除起始按钮，加「用于群发」和复制 API 示例 |
| [template-dialogs.tsx](../../web/src/features/mailbox/components/templates/template-dialogs.tsx) | 测试收件人默认值和文案 |
| [mail-html-frame.tsx](../../web/src/features/mailbox/components/mail-html-frame.tsx) | 可选地允许 `https:` 图片，默认仍然禁止 |
| [mail-broadcasts.tsx](../../web/src/features/mailbox/components/mail-broadcasts.tsx)、[broadcast-editor.tsx](../../web/src/features/mailbox/components/broadcasts/broadcast-editor.tsx)、[use-broadcast-editor.ts](../../web/src/features/mailbox/components/broadcasts/use-broadcast-editor.ts) | 支持 `template` 参数和模板库链接 |
| [transactional-templates-tab.tsx](../../web/src/features/developer/components/transactional-templates-tab.tsx)、[transactional-template-dialog.tsx](../../web/src/features/developer/components/transactional-template-dialog.tsx) | 支持 `starter` 参数、预填草稿和替换确认 |
| [inline-quick-reply.tsx](../../web/src/features/mailbox/components/inline-quick-reply.tsx) | 常用回复和未填检查 |
| `mailbox` 和 `developer` 语言文件（中英文） | 第 7 节的文案，删除 `templates.starters` |
| `CHANGELOG.md` | 用户可见的变化 |

**删除：** [template-starters.ts](../../web/src/features/mailbox/utils/template-starters.ts)。原来的 3 个起始模板由模板库代替，不保留两套入口。

**契约：** `contracts/`、`api/`、`admin/` 都不改，没有迁移和新环境变量。

**并行开发提醒：** 当天工作区里，模板、群发、开发者和语言文件都有其他会话未提交的改动。应在当前分支合并后再开始，否则几乎每个修改项都会冲突。新增文件可以提前写。

### 9.5 事务模板的已知取舍

开发者弹窗只编辑 HTML，并且保存时把 `design` 设为空。第一期把模板库渲染好的 HTML 和文本填进去，用户能改文字，但不能用可视化编辑。给事务模板加可视化编辑放到后续。

## 10. 安全、隐私和性能

### 10.1 安全

- 品牌信息经过现有的转义和安全链接检查，只接受 `https://` 的 Logo。
- 验证码、重置链接和邀请链接声明为保密变量，现有 API 会在日志中遮盖。
- 模板标识只在内置目录里查找，不拼接路径，不从网络加载模板。
- 常用回复插入的是纯文本，不会产生 HTML。

### 10.2 预览图片

邮件阅读框禁止加载网络图片，是为了防止发件人知道邮件被打开。**这个默认值不能改。** 只在预览自己团队的模板时允许 `https:` 图片，用显式参数开启。收到的邮件、管理后台的内容查看都不得使用这个参数，并用测试锁定默认策略。

副作用：预览会让浏览器请求 Logo 所在的服务器。地址由用户自己填写，或由同团队有权限的成员写入模板；继续使用 `no-referrer`。

### 10.3 性能

模板内容用动态导入，不进入收件箱首屏；回复菜单第一次打开时才加载。所有路由都要保持在 [performance-budgets.json](../../web/performance-budgets.json) 的预算内。卡片不使用 iframe，同一时间只渲染一个完整预览。

### 10.4 运行和回滚

没有新的服务端指标，继续使用现有的 `request_id`、发送日志和错误码。回滚 Web 即可，已保存的模板是普通数据，旧版也能打开和发送。浏览器里的品牌偏好会被旧版忽略。

## 11. 测试

| 关注点 | 验证方式 | 位置 |
|---|---|---|
| 目录不变量、两种语言一致、变量声明匹配 | 单元测试，遍历 16 个模板 | 新增 `web/src/test/template-gallery-catalog.test.ts` |
| 品牌套用、特殊字符、无效 Logo、深色颜色 | 单元测试 | 新增 `web/src/test/template-gallery-brand.test.ts` |
| 浏览、筛选、语言、预览、后退、键盘操作 | 组件测试 | 新增 `web/src/test/template-gallery-ui.test.tsx` |
| 使用模板只产生未保存草稿、重名加序号、上限错误 | 组件测试 | 更新 `web/src/test/mail-templates-ui.test.tsx` |
| 预填群发、模板已删除、没有权限 | 组件测试 | 更新 `web/src/test/mail-broadcasts-ui.test.tsx` |
| 预填事务模板、不静默覆盖已有草稿 | 组件测试 | 更新 `web/src/test/developer-templates-ui.test.tsx` |
| 回复插入、撤销、未填检查、快捷键、没有权限时不请求 | 组件测试 | 更新 `web/src/test/quick-reply-keeps-input.test.tsx` |
| 收到的邮件仍然禁止网络图片 | 组件测试 | 更新 `web/src/test/mailbox-ui.test.tsx` |
| 语言文件结构一致 | 类型检查和现有 i18n 测试 | 现有 |

目录里的 16 个模板还要用真实 API 校验一次：逐个调用 `POST /v1/mail-template-previews`；事务模板在开发环境逐个保存。浏览器和 API 各有一份解析器，这一步用来发现差异。

```bash
cd web && corepack pnpm vitest run src/test/template-gallery-catalog.test.ts src/test/template-gallery-brand.test.ts src/test/template-gallery-ui.test.tsx src/test/mail-templates-ui.test.tsx src/test/mail-broadcasts-ui.test.tsx src/test/developer-templates-ui.test.tsx src/test/quick-reply-keeps-input.test.tsx src/test/mailbox-ui.test.tsx
cd web && corepack pnpm type-check
cd web && corepack pnpm lint
cd web && corepack pnpm build
```

浏览器走查：桌面和 375px 宽度、浅色和深色界面、中文和英文。真实客户端至少检查 Gmail 网页版、一款手机邮件应用和一款国内邮箱，确认 Logo、按钮和中文换行正常。

## 12. 风险

| 风险 | 影响 | 处理 |
|---|---|---|
| 品牌只存在当前浏览器 | 同事看不到，换电脑要重填 | 弹窗里写明；第二期加团队品牌 |
| 用户没有公开的 Logo 地址 | Logo 用不上 | 不填时显示品牌名，效果仍然完整 |
| 深色预览和真实客户端不同 | 用户误以为所见即所得 | 标明仅供参考，引导发测试 |
| 没填的方括号内容被发给客户 | 影响用户形象 | 发送前确认。用户改写过的提示检测不到，接受 |
| 两人同时编辑同一个模板 | 后保存的覆盖先保存的 | 现有问题，模板用得多了会更常见，列入后续 |
| 与进行中的界面改动冲突 | 合并困难 | 等当前分支合并后再改现有文件 |
| 文案被当作法律保证 | 合规误解 | 只提醒，不声称合规；法规链接以原文为准 |
| 第三方页面变化 | 调研过时 | 功能不依赖这些页面 |

## 13. 验收标准

- 新团队没有模板时，能从空状态进入模板库，选择、改品牌、收到测试邮件，全程不写 HTML。
- 点「使用模板」后直接离开并放弃，服务器上没有新增模板。
- 品牌设置一次后，同一浏览器同一团队的 16 个模板都使用它；换到另一个团队不会带过去。
- 手机预览在 375px 下没有整页横向滚动。
- 「新功能上线」能从模板库走到群发草稿，并列出需要填写的变量。
- 「注册验证码」保存后，发送日志中看不到验证码。
- 没有 `templates` 权限的成员仍能使用 3 个内置回复。
- 回复里还有未填提示时，点发送和按快捷键都会先询问。
- 打开收到的邮件时，仍然不加载网络图片。

## 14. 后续

| 顺序 | 内容 | 需要的改动 |
|---|---|---|
| 第二期 | **团队共享品牌** | 最小 API 改动：新增 `GET`、`PUT /v1/mail-brand`，每个组织一行，字段同 8.3 |
| 第二期 | **Logo 上传** | 需要公开资产存储，与现有资产模块的边界冲突，要先做架构决定 |
| 第二期 | 事务模板可视化编辑 | 只改 Web：弹窗保存 `design`，并处理变量声明。API 已经接受两种类型的 `design`（`template_service.go` 的 `buildTemplate`） |
| 第三期 | 模板版本和冲突检测 | `PUT` 增加版本前提，冲突返回 `409`；新增历史表 |
| 第三期 | 邮件自带深色样式 | 修改渲染器并在多个客户端实测 |
| 视反馈 | 更多模板：入职欢迎、录用通知、生日祝福、合同到期、满意度调查、外贸开发信 | 外贸开发信涉及未经同意的联系，先评估退信、投诉和合规 |

`/v1/mail-brand` 草案，供第二期立项时使用，不属于第一期：

```text
COMMAND put_mail_brand(actor, organization_id, request)
BIND actor, organization_id FROM authenticated_context
REQUIRE actor 是该组织的有效成员 ELSE 404 ORGANIZATION.NOT_FOUND
REQUIRE actor 有 templates 权限 ELSE 403 ORGANIZATION.FEATURE_NOT_GRANTED
VALIDATE name 1..100, logo_url https 或空, accent #rrggbb, address 0..200
  ELSE 422 COMMON.VALIDATION_FAILED
BEGIN TRANSACTION mailbox
  按 organization_id 写入或替换一行
COMMIT
RETURN 200 { name, logo_url, accent, address, updated_at }
```

重复提交得到相同结果，同时提交时后写的生效。读取权限与模板读取相同。契约写入 `contracts/mail/DELIVERY.md`。

## 15. 待定事项

没有收到不同意见时，按默认执行。

| 问题 | 默认 | 理由 |
|---|---|---|
| 品牌先存浏览器，还是先加 API？ | 先存浏览器 | 不改 API 就能上线；已保存的模板不受影响 |
| 第一期是否包含收件箱常用回复？ | 包含，作为最后一步 | 这是和单纯发信平台的主要区别；赶时间时可以后发 |
| 是否删除原来的 3 个起始模板？ | 删除 | 避免两套入口 |
| 模板内容是否放在语言文件之外？ | 是 | 模板语言独立于界面语言，也不增加首屏体积 |
| 个人空间是否开放模板页？ | 不开放，只提供内置回复 | 符合现有的空间划分 |
| 是否自动给中文群发加「广告」？ | 不加，只提醒 | 系统无法判断内容是不是广告 |
