import type { LocaleMessageShape } from '../../locale-message-shape';
import type { AccountMessages } from './en-US';

const messages = {
  spaces: {
    title: '空间',
    description: '个人空间只属于你自己。每个团队相互独立，有各自的邮件、成员和设置。',
    create: '创建团队',
    list: '你的空间',
    onlyYou: '仅自己可见',
    open: '打开',
    openNamed: '打开{name}',
    manage: '管理',
    manageNamed: '管理{name}',
    leave: '退出',
    leaveNamed: '退出{name}',
    noTeams: '你还没有加入任何团队。可以创建一个，或接受收到的邀请。',
    startTitle: '打开 Zmail 时进入',
    startDescription: '登录后首先进入的空间，仅在当前浏览器生效。',
    startLast: '上次使用的空间',
    note: '退出团队后，你将无法再访问它的邮箱。所有者需要先把团队转让给其他人。',
  },
  preferences: {
    title: '偏好',
    description: '按你的习惯设置 Zmail 的外观和使用方式。',
    language: '语言',
    languageDescription: 'Zmail 菜单和提示使用的语言。',
    appearance: '外观',
    appearanceDescription: '跟随设备，或始终使用浅色、深色。',
    appearanceSystem: '跟随设备',
    palette: '配色主题',
    paletteDescription: '浅色和深色下都可用，保存在这台设备上。',
    palettes: {
      blueprint: '蓝图',
      paper: '纸张',
      forest: '松林',
      plum: '梅紫',
      graphite: '石墨',
      classic: '经典',
    },
  },
  notifications: {
    title: '通知',
    description: '设置 Zmail 如何提醒你有新邮件，对所有空间生效。',
  },
  security: {
    title: '安全',
    description: '保护你的账号，对所有空间生效。',
    apiKeys: 'API 密钥',
    apiKeysDescription: '让你自己的代码或 AI 工具以你的身份使用 Zmail。',
    manageApiKeys: '管理 API 密钥',
  },
  apps: {
    title: '邮件客户端',
    description:
      '在 Apple 邮件、Outlook、Thunderbird 或手机上收发 Zmail 邮件。每台设备使用单独的密码。',
    loadError: '无法加载你的空间。',
    retry: '重试',
    noSpaces: '请先创建邮箱，再回来把它添加到邮件客户端。',
    signIn: '登录用户名',
  },
} as const satisfies LocaleMessageShape<AccountMessages>;

export default messages;
