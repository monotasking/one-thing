import { defineExtension } from '@onething/backend-next/extension'
import { PROJECT_TOOL_SET, ThreadOpenTool } from './threads-tools.js'

const THREAD_ENDING_TOOLS = ['exit'] as const

export const threadsExtension = defineExtension({
  manifest: {
    id: 'threads',
    name: '项目线程',
    version: '0.0.0',
    texts: ['threads-tool-thread-open.md'],
    description: '项目(project 会话)里开线程(带父的 coding 子会话)。只有一只工具 thread_open { title, instructions }:建会话并把 instructions 当第一句发过去,答它的名字 #T<n>;第一句没发出去时错误里写明已建、用 write #T<n> 补。工具集合 project 只有它。线程的工具怎么挑都带着核心的 exit(settings 变换的 requiredTools)。线程与项目之间的话、线程的状态都不归这里:互相写用核心的 write #名字,线程的状态在进程表(task.list)里。',
  },
  activate(api) {
    api.stages.transform('settings', ({ identity }) => (identity.kind === 'coding' && identity.parentId !== null ? { requiredTools: THREAD_ENDING_TOOLS } : {}))
    api.tools.register(new ThreadOpenTool(api))
    api.tools.registerSet({ id: PROJECT_TOOL_SET, members: ['thread_open'] })
  },
})
