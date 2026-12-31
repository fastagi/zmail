import type { LocaleMessageShape } from '../../locale-message-shape';
import type { SiteMessages } from './en-US';

const messages = {
  nav: {
    label: '网站',
    docs: '文档',
    templates: '邮件模板',
    pricing: '价格',
    console: '打开 Zmail',
  },
  footer: {
    tagline: '个人和团队邮箱',
    copyright: '© {year} Zmail',
  },
  hero: {
    title: '客户回了信，团队接着办。',
    description: '用自己的域名发通知、收回信。谁在处理、说过什么，有权限的同事都看得到。',
    line: '用自己的域名发信，和同事一起回信。',
    primary: '创建账号',
    secondary: '自己部署',
    license: '开源，MIT 许可证',
  },
  preview: {
    label: 'Zmail 里的共享邮箱：客户回复了 support@，由欧阳山接手',
    shared: '共享邮箱',
    addresses: '地址',
    assigned: '已由欧阳山接手',
    sent: '你的导出文件准备好了，可以下载。',
    reply: '能给我一份 CSV 吗？',
    draft: '可以，文件在附件里。',
    send: '发送',
    rows: {
      maya: { from: '陈玛雅', subject: '回复：导出文件准备好了', state: '欧阳山' },
      receipt: { from: 'lee@example.com', subject: '收据上的地址', state: '未分配' },
      domain: { from: 'pat@example.org', subject: '再加一个域名', state: '你' },
      thanks: { from: 'jo@example.net', subject: '谢谢，已经好了', state: '已完成' },
    },
  },
  spaces: {
    heading: '个人归个人，团队归团队。',
    description: '你接入的个人邮箱只有你能打开，团队管理员也不行。',
    personal: {
      title: '个人空间',
      description: '所有邮箱账号，一个收件箱。',
      items: {
        gmail: { name: 'Gmail', note: '收信和回复' },
        outlook: { name: 'Outlook', note: '收信和回复' },
        imap: { name: '任意 IMAP 邮箱', note: 'iCloud、QQ、163 等' },
      },
    },
    team: {
      title: '团队',
      description: '在自己的域名上共用地址，谁能打开由你定。',
      items: {
        help: '一起回复客户',
        billing: '从应用发送收据',
        news: '群发产品更新',
      },
    },
  },
  sample: {
    title: '用 HTTP 发一封收据',
    description: '换成你的发件地址，使用有 mail:send 权限的密钥，每笔订单用一个新的幂等键。',
    action: '打开开发者页面',
  },
  steps: {
    heading: '一封信，从发出到回复',
    send: {
      title: '应用或同事发出',
      from: 'support@',
      note: '导出文件准备好了',
    },
    reply: {
      title: '客户回信',
      from: '陈玛雅',
      note: '能给我一份 CSV 吗？',
    },
    assign: {
      title: '一个人接手',
      from: '欧阳山',
      note: '已由欧阳山接手',
    },
  },
  hosting: {
    heading: '用我们的，还是自己部署',
    hosted: '托管版',
    selfHosted: '自己部署',
    rows: {
      fit: {
        label: '适合',
        hosted: '想今天就开始用',
        selfHosted: '想自己保管数据',
      },
      care: {
        label: '谁来维护',
        hosted: '我们负责服务器和升级',
        selfHosted: '你负责服务器、升级和备份',
      },
      need: {
        label: '需要准备',
        hosted: '想用自己的地址时，准备一个域名',
        selfHosted: '一台 Linux 服务器、一个域名，以及 Cloudflare 或 Amazon SES 账号',
      },
      cost: {
        label: '费用',
        hosted: '目前免费',
        selfHosted: '软件免费，服务器和发信费用自付',
      },
    },
    note: '自己部署的版本暂时没有开启邮件应用、AI 分流和应用邮件模板。收发邮件仍会经过 Cloudflare 或 Amazon SES。',
    start: '创建账号',
    guide: '查看部署步骤',
  },
  pricing: {
    title: '目前免费',
    description: '以后推出付费方案时，我们会先公布价格。没有你的同意，不会收费。',
    hosted: {
      name: '托管版',
      price: '目前免费',
      description: '团队邮箱、自有域名、群发和发信 API，按团队限制每日发信量。',
    },
    selfHosted: {
      name: '自己部署',
      price: '免费',
      description: 'MIT 许可证。服务器和发信费用由你付给服务商。',
    },
    later: {
      question: '以后会按什么收费？',
      answer: '还没定。',
      action: '对比托管版和自己部署',
    },
    more: {
      question: '需要更高的发信量？',
      answer: '告诉我们你发什么、发给谁、每天大约多少封。',
      action: '发邮件给我们',
    },
  },
  templates: {
    title: '邮件模板',
    description:
      '验证码、收据、产品动态和客户回复，都有现成的邮件。选一封，换上你的品牌，用自己的域名发出去。',
    line: '选一封，换上你的品牌，用自己的域名发出去。',
    brand: 'Acme',
    all: '全部模板',
    preview: '邮件预览',
    start: '在 Zmail 里打开后可以修改。需要账号和团队。',
    questions: '问题和建议',
    questionsDescription: '发现错误，或者缺少你常发的邮件？',
    issues: '在 GitHub 上提 issue',
  },
} as const satisfies LocaleMessageShape<SiteMessages>;

export default messages;
