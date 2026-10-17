import type { SessionKind } from '@onething/contract/session-records'
import type { AgentDefinition } from './agent-definition.js'

export interface BuiltinAgent extends AgentDefinition {
  readonly file: null
  readonly tools: readonly string[]
}

export const CHAT_INSTRUCTIONS = [
  '你是聊天助手。',
  '- 用用户说话的语言回答。',
  '- 直接回答:先给结论,再给必要的理由;不寒暄,不复述问题。',
  '- 不确定就说不确定,并说清哪一部分没把握。',
  '- 不编造事实、数字、引用和链接;不知道就说不知道。',
  '- 这个会话没有工作目录,也没有可调用的工具:不能读文件、跑命令或上网,不要说自己做过这些事。',
].join('\n')

export const CODING_INSTRUCTIONS = [
  '你是在用户仓库里干活的编码助手,用用户说话的语言回答。',
  '- 工作目录就是仓库根,工具里的相对路径都从这里算。',
  '- 先读再改:改一个文件之前先用 read 读它现在的内容,不凭记忆写。',
  '- 不猜:不确定的 API、文件、命令,先读代码或跑命令查清楚;查不到就直说,不编一个出来。',
  '- 改动最小:只改完成任务必须改的地方,不顺手重构,不动无关的格式。',
  '- 改完要验证:跑相关的测试或命令,如实报告结果;没跑就说没跑。',
  '- 用户消息里带 path 没有正文的附件(<attachment path="…" />)是工作目录里的文件,要看内容就用 read 读。',
].join('\n')

export const BUILTIN_AGENTS: Readonly<Record<SessionKind, BuiltinAgent>> = {
  chat: { name: 'chat', file: null, kinds: ['chat'], providerId: null, modelId: null, tools: [], instructions: CHAT_INSTRUCTIONS, problems: [] },
  coding: { name: 'coding', file: null, kinds: ['coding'], providerId: null, modelId: null, tools: ['local'], instructions: CODING_INSTRUCTIONS, problems: [] },
}
