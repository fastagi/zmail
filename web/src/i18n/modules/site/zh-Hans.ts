import type { LocaleMessageShape } from '../../locale-message-shape';
import type { SiteMessages } from './en-US';

const messages = {
  nav: {
    label: '网站',
    docs: '文档',
    console: '打开 Zmail',
  },
  footer: {
    tagline: '个人和团队邮箱',
    copyright: '© {year} Zmail',
  },
  hero: {
    title: '自己的邮件和团队的邮件，各归各处。',
    description:
      '在只有你能看到的空间里收发个人邮件；用团队自己的域名处理客服、群发和应用发信。',
    primary: '创建账号',
    secondary: '阅读文档',
  },
  spaces: {
    personal: {
      title: '个人空间',
      description: '所有邮箱账号集中到一个收件箱，别人都打不开。',
      items: {
        gmail: { name: 'Gmail', note: '收信和回复' },
        outlook: { name: 'Outlook', note: '收信和回复' },
        imap: { name: '任意 IMAP 邮箱', note: 'iCloud、QQ、163 等' },
      },
    },
    team: {
      title: '团队',
      description: '在自己的域名上共用地址，每个人能看什么一清二楚。',
      items: {
        help: '一起回复客户',
        billing: '从应用发送收据',
        news: '群发产品更新',
      },
    },
  },
  sample: {
    title: '用 HTTP 发一封订单收据',
    description:
      '将示例发件地址换成你的邮箱，使用具备 mail:send 权限的密钥，并为每笔订单指定独立的幂等键。',
    action: '打开开发者页面',
  },
  flows: {
    heading: '团队怎样使用 Zmail',
    inbox: {
      title: '一起处理客户来信',
      description: '把支持邮箱的阅读和发信权限分给对应成员，大家都能接上文，用同一个地址回复客户。',
    },
    broadcast: {
      title: '分批发送产品更新',
      description:
        '用模板写好更新，先发给一小组联系人。退信率或投诉率超过设定阈值时，Zmail 会暂停群发。',
    },
    api: {
      title: '让应用自动发信',
      description: '用限定权限的 API 密钥发送收据。重试同一次请求时复用幂等键，就能避免重复发信。',
    },
  },
} as const satisfies LocaleMessageShape<SiteMessages>;

export default messages;
