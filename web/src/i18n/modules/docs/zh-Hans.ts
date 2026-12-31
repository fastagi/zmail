import type { LocaleMessageShape } from '../../locale-message-shape';
import type { DocsMessages } from './en-US';

const messages = {
  meta: {
    title: '使用文档与 API 指南',
    description: '用 POST /v1/emails 从应用发信，使用自动遮盖验证码的模板，查询投递状态，并为团队配置邮箱。',
  },
  hero: {
    title: '发送一封邮件',
    description: '从服务器用一个请求发出收据或验证码，也可以用自己的域名给团队配置邮箱。',
    primaryCta: '到「开发者」创建密钥',
    secondaryCta: '打开收件箱',
  },
  toc: {
    heading: '本页目录',
    quickstart: '发送邮件',
    templates: '模板',
    statusIdempotency: '状态与安全重试',
    authPermissions: '密钥与权限',
    enterpriseMail: '团队邮箱',
  },
  code: {
    copy: '复制',
    copied: '已复制',
    tabs: {
      node: 'Node.js / TS',
      curl: 'curl',
      python: 'Python',
      go: 'Go',
      http: 'HTTP',
      json: '响应示例 (202)',
      statusJson: '响应示例 (200)',
    },
    aria: {
      directSend: '代码直发邮件示例',
      directResponse: '发信接口响应示例',
      templateSend: '模板发信代码示例',
      statusQuery: '查询发送状态请求与响应示例',
    },
  },
  quickstart: {
    heading: '发出第一封邮件',
    summary: '通过一个接口直接从代码发送 HTML 或纯文本。只需要一个已验证的发信域名，不用先建邮箱，也不用先建模板。',
    highlights: {
      endpointLabel: '统一发信接口',
      endpointDesc: '同一地址同时支持代码直发 HTML/文本与模板发信。',
      authLabel: '每个密钥只属于一个团队',
      authDesc:
        '在团队的「开发者」页面创建密钥，请求时带上 Authorization: Bearer ZMAIL_API_KEY。密钥本身已经对应团队，不用再传 Organization-Id。',
      domainLabel: '只需已验证域名',
      domainDesc:
        '可直接指定该域名下的任意发件地址，例如 noreply@yourdomain.com。',
    },
    responseHeading: '返回结果',
    responseNote:
      '首次接收返回 202 Accepted，并在 Location 响应头中给出 /v1/emails/{id}，可用于后续查询投递状态。',
  },
  templates: {
    heading: '模板发信，自动遮盖验证码',
    summary:
      '在同一个 POST /v1/emails 接口上，将请求体切换为 template + variables，即可启用模板发信模式。',
    reasons: {
      nonEngineerTitle: '改文案不用发版',
      nonEngineerDesc: '有权编辑团队「模板」的人可以直接修改标题和正文，后端代码不用动。',
      maskingTitle: '自动遮盖验证码（••••••）',
      maskingDesc: '标记为敏感的变量（例如登录验证码）会完整送达收件人，在团队的「投递记录」里只显示 ••••••。',
    },
  },
  status: {
    heading: '状态与安全重试',
    summary: '查看每封邮件投递到了哪一步；请求超时后可以放心重试，不会重复发信。',
    queryDesc: '使用 POST /v1/emails 返回的 id，请求 GET /v1/emails/{id} 获取最新投递状态。',
    lifecycleHeading: '各个状态的含义',
    statuses: {
      queued: {
        name: 'queued',
        desc: '请求已被 Zmail 受理，正在队列中等待出站投递。',
      },
      sent: {
        name: 'sent',
        desc: '已成功投递至上游发信通道或目标邮箱服务器。',
      },
      accepted: {
        name: 'accepted',
        desc: '目标邮件服务器已明确确认接收该邮件。',
      },
      bounced: {
        name: 'bounced',
        desc: '被对方服务器退信（例如地址不存在、邮箱已满或触发策略拒收）。',
      },
      failed: {
        name: 'failed',
        desc: '重试后仍未能完成投递，可在团队的「投递记录」里查看具体原因。',
      },
    },
    idempotencyHeading: '可选请求头：Idempotency-Key',
    idempotencyPoints: {
      omit: '普通新发信可直接省略 Idempotency-Key，服务端会自动将其视为一次新发送。',
      reuse:
        '需要防重复时，传入稳定的业务幂等键（如 order-1042-receipt）；遇到网络超时重试时复用同一个 Key，Zmail 会直接返回 200 OK 与原记录，不会重复发送。',
      conflict:
        '如果使用同一个 Idempotency-Key 但修改了请求体内容，接口会返回 409 Conflict，防止误发。',
    },
  },
  auth: {
    heading: '密钥与权限',
    summary: '每个 API 请求都使用限定权限的密钥，谁能创建密钥由团队决定。',
    headersHeading: '支持的认证请求头',
    bearerTitle: 'Authorization: Bearer ZMAIL_API_KEY',
    bearerBadge: '推荐',
    bearerDesc: '标准 Bearer Token 认证方式，与上方所有代码示例一致。',
    xApiKeyTitle: 'X-API-Key: ZMAIL_API_KEY',
    xApiKeyDesc: '同样受支持，便于兼容现有代理或旧版客户端。',
    orgScopeHeading: '请求属于哪个团队',
    orgBound: '为单个团队创建的密钥（新密钥默认如此）已经对应团队，不用传 Organization-Id 请求头。',
    legacyMultiOrg: '覆盖多个团队的旧密钥，每次请求都要传 Organization-Id: ORG_ID，值为团队的 ID。',
    grantHeading: '给成员开通开发者权限',
    grantDesc: '团队所有者或管理员打开「团队管理」下的「成员」，为成员开通开发者权限并选择可用域名。对方就能创建 API 密钥并从这些域名发信，不必成为管理员。',
    grantCta: '打开成员页面',
  },
  enterprise: {
    heading: '团队邮箱',
    summary: '除了 API，团队还可以用自己的域名收发全部邮件，只需三步。',
    steps: {
      step1Title: '接入域名',
      step1Desc:
        '打开「团队管理」下的「域名与发信」，通过 Cloudflare 接入域名，选择仅发信（用于应用邮件）或收发一体（用于团队邮箱）。SPF、DKIM、DMARC 和 MX 记录会自动配置。',
      step2Title: '邀请同事并分配地址',
      step2Desc: '在「成员」里邀请同事，再到「邮箱」里创建地址，例如 alice@yourdomain.com，或共用的 support@yourdomain.com。',
      step3Title: '在习惯的地方收发邮件',
      step3Desc:
        '可以直接用网页版，也可以在「账号设置 › 邮件客户端」里接入 Apple Mail、Outlook 或 Thunderbird。想接入自己的 Gmail、飞书、163 或 QQ 邮箱，请到个人空间的「管理账号」。',
    },
  },
} as const satisfies LocaleMessageShape<DocsMessages>;

export default messages;
