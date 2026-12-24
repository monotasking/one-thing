import { defineExtension } from '@onething/backend-next/extension'
import { reportEnding } from './threads-report.js'
import { PROJECT_TOOL_SET, ThreadOpenTool } from './threads-tools.js'

const THREAD_ENDING_TOOLS = ['exit'] as const

export const threadsExtension = defineExtension({
  manifest: {
    id: 'threads',
    name: '项目线程',
    version: '0.0.0',
    texts: ['threads-tool-thread-open.md', 'threads-report.md'],
    description: '项目与编程会话里开线程(带父的 coding 子会话)。只有一只工具 thread_open { title, instructions, context?, model? }:建会话并把 instructions 当第一句发过去,答它的名字 #T<n>;context 写 fork 时线程带着开它的会话到这次调用之前的对话开始(核心 sessions.create 的 fork);model 写模型名字的一部分,在这个空间能用的模型(启用着、有钥匙)里按全名、模型 id、每个词都出现的顺序对,对得上唯一一个就记成线程自己的模型,对不上或对得上好几个就不建会话、列出候选与价格;第一句没发出去时错误里写明已建、用 write #T<n> 补。工具集合 project 只有它。线程的工具怎么挑都带着核心的 exit(settings 变换的 requiredTools)。线程每一轮停下时(不是用户自己在线程里问的那种、也不是被中止的)叫醒开它的会话,来源是 session:<线程>,带上最后的回复原文,超过工具结果的上限就留头尾、全文存成文件给号。线程与开它的会话之间别的话、线程的状态都不归这里:互相写用核心的 write #名字,线程的状态在进程表(task.list)里。',
  },
  activate(api) {
    api.stages.transform('settings', ({ identity }) => (identity.kind === 'coding' && identity.parentId !== null ? { requiredTools: THREAD_ENDING_TOOLS } : {}))
    api.tools.register(new ThreadOpenTool(api))
    api.sessions.observe(({ sessionId, record }) => (record.type === 'run/end' ? reportEnding(api, sessionId, record.data) : undefined))
    api.tools.registerSet({ id: PROJECT_TOOL_SET, members: ['thread_open'] })
  },
})
