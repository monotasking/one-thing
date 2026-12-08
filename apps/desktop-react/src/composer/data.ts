import type { CommandEntry } from '../data/commands-source'
import type { AskSpec } from './types'


export const DEV_COMMANDS: CommandEntry[] = [
  {
    id: 'ask-demo',
    name: '/ask-demo',
    desc: 'dev · 模拟一组 AI 反问',
    usage: '/ask-demo',
    kind: 'dev',
    insertText: '/ask-demo',
    allowArgs: false,
    action: 'ask-demo',
  },
]


export const ASK_DEMO_SPEC: AskSpec = {
  questions: [
    {
      tag: '徽标',
      q: '徽标那处要一并改吗?',
      multi: false,
      opts: [
        { l: '一并改', d: '徽标与生图路由从此同一判据' },
        { l: '不改', d: '本次只动三处读取点' },
      ],
    },
    {
      tag: '验证',
      q: '这批改动要跑哪些验证?',
      multi: true,
      opts: [
        { l: 'providers 套件', d: '77 例,约 40s' },
        { l: '全量测试', d: '11k 例,约 6min' },
        { l: '真机走查', d: '起 dev server 手动过' },
      ],
    },
    {
      tag: '提交',
      q: '改完直接提交吗?',
      multi: false,
      opts: [
        { l: '直接提交', d: 'haiku 生成提交信息' },
        { l: '先看 diff', d: '过目后你说了算' },
      ],
    },
  ],
}
