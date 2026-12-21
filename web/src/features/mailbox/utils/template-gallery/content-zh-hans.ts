import { button, footer, heading, text } from '@/features/mailbox/utils/template-gallery/blocks';
import type { LocalizedContent } from '@/features/mailbox/utils/template-gallery/types';

const firstName = { prompt: '名字', sample: '小王' } as const;

export const content: LocalizedContent = {
  'signup-code': {
    name: '注册验证码',
    purpose: '注册或登录时确认邮箱。',
    subject: '[[brand]] 验证码',
    blocks: [
      heading('确认你的邮箱'),
      text('请输入以下验证码继续：\n**{{code}}**\n{{minutes|10}} 分钟内有效。'),
      footer('如果不是你本人操作，忽略这封邮件即可。请不要把验证码告诉任何人。'),
    ],
    samples: { code: '482913', minutes: '10' },
    prompts: { code: '验证码', minutes: '有效分钟数' },
  },
  'password-reset': {
    name: '重置密码',
    purpose: '用户申请重设密码时发送。',
    subject: '重置你的 [[brand]] 密码',
    blocks: [
      heading('设置新密码'),
      text('我们收到了重置密码的申请。下面的链接 {{minutes|30}} 分钟内有效。'),
      button('重置密码', '{{reset_url}}'),
      footer('如果不是你申请的，密码不会改变，忽略这封邮件即可。'),
    ],
    samples: { reset_url: 'https://example.com/reset', minutes: '30' },
    prompts: { reset_url: '重置链接', minutes: '有效分钟数' },
  },
  'team-invitation': {
    name: '团队邀请',
    purpose: '邀请同事加入产品中的团队。',
    subject: '{{inviter}} 邀请你加入 {{team}}',
    blocks: [
      heading('加入 [[brand]] 上的 {{team}}'),
      text('{{inviter}} 邀请你加入 {{team}}，接受邀请后就可以开始协作。'),
      button('接受邀请', '{{invite_url}}'),
      footer('如果你不认识对方，忽略这封邮件即可，不会有任何影响。'),
    ],
    samples: { inviter: '小李', team: '设计组', invite_url: 'https://example.com/invite' },
    prompts: { inviter: '邀请人', team: '团队名称', invite_url: '邀请链接' },
  },
  'new-sign-in': {
    name: '新登录提醒',
    purpose: '新设备登录后提醒本人。',
    subject: '你的 [[brand]] 账号有新的登录',
    blocks: [
      heading('这是你本人登录的吗？'),
      text(
        '设备：{{device}}\n地点：{{location|未知}}\n时间：{{signed_in_at}}\n\n如果是你本人，无需任何操作。'
      ),
      button('保护我的账号', '{{secure_url}}'),
      footer('只有当你不认识这次登录时，才需要点上面的按钮。'),
    ],
    samples: {
      device: 'Mac 上的 Chrome',
      location: '示例市',
      signed_in_at: '12 月 1 日 09:30',
      secure_url: 'https://example.com/security',
    },
    prompts: {
      device: '设备',
      location: '地点',
      signed_in_at: '登录时间',
      secure_url: '安全设置链接',
    },
  },
  'payment-receipt': {
    name: '付款收据',
    purpose: '付款成功后的凭证。',
    subject: '[[brand]] 付款收据 {{order_number}}',
    blocks: [
      heading('付款成功'),
      text(
        '{{first_name|你好}}：\n感谢付款，我们已经收到。\n\n金额：**{{amount}}**\n订单号：{{order_number}}\n付款时间：{{paid_at}}'
      ),
      button('查看收据', '{{receipt_url}}'),
      footer('对这笔付款有疑问？请联系 [[brand]]。'),
    ],
    samples: {
      first_name: firstName.sample,
      amount: '¥199.00',
      order_number: 'A-1042',
      paid_at: '2026 年 12 月 1 日',
      receipt_url: 'https://example.com/receipts/a-1042',
    },
    prompts: {
      first_name: firstName.prompt,
      amount: '带币种的金额',
      order_number: '订单号',
      paid_at: '付款时间',
      receipt_url: '收据链接',
    },
    note: '收据不能代替发票。',
  },
  'payment-failed': {
    name: '付款失败',
    purpose: '续费扣款失败后的提醒。',
    subject: '[[brand]] 扣款未成功',
    blocks: [
      heading('请检查付款方式'),
      text(
        '{{first_name|你好}}：\n{{amount}} 的付款没有成功，我们会在 {{retry_date}} 再次扣款。在那之前更新付款方式，服务就不会中断。'
      ),
      button('更新付款方式', '{{update_url}}'),
      footer('如果已经更新过，无需再操作。'),
    ],
    samples: {
      first_name: firstName.sample,
      amount: '¥199.00',
      retry_date: '12 月 8 日',
      update_url: 'https://example.com/billing',
    },
    prompts: {
      first_name: firstName.prompt,
      amount: '带币种的金额',
      retry_date: '下次扣款日期',
      update_url: '付款设置链接',
    },
  },
  'trial-ending': {
    name: '试用即将到期',
    purpose: '试用结束前的提醒。',
    subject: '你的 [[brand]] 试用将于 {{trial_end_date}} 结束',
    blocks: [
      heading('试用快结束了'),
      text(
        '{{first_name|你好}}：\n{{plan}} 的试用将于 {{trial_end_date}} 结束。在那之前选择套餐，就可以继续使用。'
      ),
      button('选择套餐', '{{upgrade_url}}'),
      footer('如果不打算继续，等试用自然结束即可。'),
    ],
    samples: {
      first_name: firstName.sample,
      plan: '专业版',
      trial_end_date: '12 月 15 日',
      upgrade_url: 'https://example.com/plans',
    },
    prompts: {
      first_name: firstName.prompt,
      plan: '套餐名称',
      trial_end_date: '试用结束日期',
      upgrade_url: '套餐链接',
    },
  },
  welcome: {
    name: '欢迎新用户',
    purpose: '注册或导入后的第一封介绍邮件。',
    subject: '欢迎使用 [[brand]]',
    blocks: [
      heading('很高兴认识你'),
      text(
        '{{first_name|你好}}：\n感谢选择 [[brand]]。建议先完成第一步设置，大约需要五分钟。\n\n遇到问题随时联系我们，会有真人看到。'
      ),
      button('开始第一步', '{{action_url}}'),
    ],
    samples: { first_name: firstName.sample, action_url: 'https://example.com/start' },
    prompts: { first_name: firstName.prompt, action_url: '按钮链接' },
  },
  'product-update': {
    name: '新功能上线',
    purpose: '告诉用户一项新功能。',
    subject: '[[brand]] 新功能：{{feature}}',
    blocks: [
      heading('{{feature}}上线了'),
      text('{{first_name|你好}}：\n{{summary}}\n\n现在就能用，不需要安装任何东西。'),
      button('看看怎么用', '{{action_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      feature: '表格导出',
      summary: '所有报表都可以下载成 CSV 文件了。',
      action_url: 'https://example.com/reports',
    },
    prompts: {
      first_name: firstName.prompt,
      feature: '功能名称',
      summary: '功能简介',
      action_url: '按钮链接',
    },
  },
  newsletter: {
    name: '月度简报',
    purpose: '定期汇总近期动态。',
    subject: '{{issue_title}}',
    blocks: [
      heading('{{issue_title}}'),
      text(
        '{{first_name|你好}}：\n{{intro}}\n\n**本期重点**\n{{story_1}}\n\n**还有这些**\n{{story_2}}'
      ),
      button('阅读全文', '{{action_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      issue_title: '本月更新',
      intro: '这个月有两处变化，都能帮你省时间。',
      story_1: '报表打开速度快了一倍。',
      story_2: '现在可以用链接分享报表。',
      action_url: 'https://example.com/news',
    },
    prompts: {
      first_name: firstName.prompt,
      issue_title: '本期标题',
      intro: '开头语',
      story_1: '第一条内容',
      story_2: '第二条内容',
      action_url: '按钮链接',
    },
  },
  'event-invitation': {
    name: '活动邀请',
    purpose: '邀请客户参加线上或线下活动。',
    subject: '邀请你参加：{{event_name}}',
    blocks: [
      heading('{{event_name}}'),
      text('{{first_name|你好}}：\n{{summary}}\n\n时间：{{event_time}}\n地点：{{event_place}}'),
      button('我要报名', '{{register_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      event_name: '冬季开放日',
      summary: '来和团队见面，看看我们正在做什么，有问题当面聊。',
      event_time: '12 月 10 日 18:00',
      event_place: '示例市样例路 12 号',
      register_url: 'https://example.com/open-house',
    },
    prompts: {
      first_name: firstName.prompt,
      event_name: '活动名称',
      summary: '活动简介',
      event_time: '活动时间',
      event_place: '地点或会议链接',
      register_url: '报名链接',
    },
  },
  'maintenance-notice': {
    name: '系统维护通知',
    purpose: '计划内的停机或变更。',
    subject: '[[brand]] 将于 {{start_time}} 维护',
    blocks: [
      heading('系统维护通知'),
      text(
        '{{first_name|你好}}：\n我们将进行计划内的系统维护。\n\n开始：{{start_time}}\n结束：{{end_time}}\n影响：{{impact}}'
      ),
      button('查看状态', '{{status_url}}'),
    ],
    samples: {
      first_name: firstName.sample,
      start_time: '12 月 24 日 22:00（北京时间）',
      end_time: '12 月 24 日 23:00（北京时间）',
      impact: '约一小时内报表只能查看，不能修改。',
      status_url: 'https://example.com/status',
    },
    prompts: {
      first_name: firstName.prompt,
      start_time: '开始时间（含时区）',
      end_time: '结束时间（含时区）',
      impact: '影响范围',
      status_url: '状态页链接',
    },
  },
  'holiday-notice': {
    name: '放假通知',
    purpose: '告知客户或同事放假安排。',
    subject: '[[brand]] {{holiday}}放假安排',
    blocks: [
      heading('{{holiday}}放假安排'),
      text(
        '{{first_name|你好}}：\n我们将于 {{start_date}} 开始放假，{{return_date}} 恢复上班。期间回复可能较慢，敬请谅解。\n\n紧急事项请联系：{{contact}}\n\n祝节日愉快！'
      ),
    ],
    samples: {
      first_name: firstName.sample,
      holiday: '元旦',
      start_date: '1 月 1 日',
      return_date: '1 月 4 日',
      contact: 'help@example.com',
    },
    prompts: {
      first_name: firstName.prompt,
      holiday: '节日',
      start_date: '放假开始日期',
      return_date: '恢复上班日期',
      contact: '紧急联系方式',
    },
  },
  'support-received': {
    name: '已收到你的问题',
    purpose: '告诉对方问题已收到，正在处理。',
    subject: '我们收到了你的问题',
    blocks: [
      text(
        '{{first_name|你好}}：\n\n感谢反馈，{{topic}}的问题已经收到。我正在查看，会在 {{reply_by}} 前回复你。\n\n如果有截图或报错信息，可以直接回复这封邮件发给我。\n\n[[brand]]'
      ),
    ],
    samples: { first_name: firstName.sample, topic: '表格导出', reply_by: '明天中午' },
    prompts: { first_name: firstName.prompt, topic: '问题主题', reply_by: '回复时间' },
  },
  'quote-follow-up': {
    name: '报价跟进',
    purpose: '确认对方对报价有没有疑问。',
    subject: '关于报价单 {{quote_number}}',
    blocks: [
      text(
        '{{first_name|你好}}：\n\n想确认一下报价单 {{quote_number}} 是否有需要说明的地方。报价有效期到 {{valid_until}}。\n\n如果数量或需求有变化，告诉我，我来更新报价。\n\n[[brand]]'
      ),
    ],
    samples: { first_name: firstName.sample, quote_number: 'Q-1042', valid_until: '12 月 31 日' },
    prompts: { first_name: firstName.prompt, quote_number: '报价单号', valid_until: '有效期' },
  },
  'interview-invitation': {
    name: '面试邀请',
    purpose: '邀请候选人参加面试。',
    subject: '[[brand]] {{position}}面试邀请',
    blocks: [
      text(
        '{{first_name|你好}}：\n\n感谢投递{{position}}岗位，我们想邀请你参加面试。\n\n时间：{{interview_time}}\n地点或会议链接：{{interview_place}}\n\n请回复确认；如果时间不方便，也可以告诉我其他合适的时间。\n\n[[brand]]'
      ),
    ],
    samples: {
      first_name: firstName.sample,
      position: '设计师',
      interview_time: '12 月 10 日 14:00',
      interview_place: 'https://example.com/meet',
    },
    prompts: {
      first_name: firstName.prompt,
      position: '岗位',
      interview_time: '面试时间',
      interview_place: '地点或会议链接',
    },
  },
};
