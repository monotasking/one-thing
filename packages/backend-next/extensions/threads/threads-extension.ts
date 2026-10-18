import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import { threadsContract } from '@onething/contract/threads'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { HistoryReadTool, HistorySearchTool } from './threads-history-tools.js'
import { THREAD_STATUS_RECORD, threadRowOf, type ThreadDeclarationData } from './threads-status.js'
import { PROJECT_TOOL_SET, THREAD_TOOL_SET, ThreadBlockedTool, ThreadDoneTool, ThreadOpenTool, ThreadReadTool, ThreadSendTool } from './threads-tools.js'
import { ThreadsTracker } from './threads-tracker.js'

const THREADS_BOARD_BLOCK = 'threads'

export interface ThreadsSettings extends Record<string, unknown> {
  readonly wakeLeadOnBlocked: boolean
}

const threadsSettingsSchema = z.object({ wakeLeadOnBlocked: z.boolean().default(false) })

export const threadsExtension = defineExtension({
  manifest: {
    id: 'threads',
    name: '项目线程',
    version: '0.0.0',
    description: '项目(project 会话)里的线程(带父的 coding 子会话)与看板。状态只从两处来:核心事实(api.sessions.status 的在跑、待答的卡、上一轮收场)与线程自己的声明(记录 ext/threads/status);判定顺序是 waiting-approval > running > 最近一条用户消息之后的声明(blocked / completed,reopened 作废之前的)> failed > idle。经 api.sessions.observe 看所有会话的账本追加,线程的状态一变发 threads.status 并只让它那个项目的环境重算;project 会话的环境块多一块 threads,一行一个线程(未完成的全列,completed 只列最近 3 条带摘要第一句,blocked / completed 带按桶写的时长)。工具集合 project(thread_open / thread_send / thread_read / history_search / history_read,给主聊天)与 thread(thread_done / thread_blocked,给线程)。会写会话的四只(thread_open 建会话并发第一句、thread_send 往线程发话、thread_done / thread_blocked 往自己的账本记声明)声明效果 session_write(核心缺省免问),调度时按目标会话串行(thread_send 把短号解析成会话 id 再比,写短号与写会话 id 的认成同一线程;thread_open 之间、同一线程的 done / blocked 之间也串行);三只只读的效果为空。thread_open 建好会话但第一句没发出去时,错误里写明 T<n> 已建、用 thread_send 补。thread_read 第一行是看板那一行,下面与 history_read 读线程同一种写法与 24KB 截断。history_search 在本项目的主聊天与全部线程的折账里按词搜(空格分开的词同一轮里都要出现,大小写不敏感,可按 since 与线程收窄),答最多 20 轮命中,带时间、主聊天或短号、消息 id 与命中行前后各一行;history_read 按范围读主聊天或一个线程的原文(从某条消息起或最近几轮,工具调用一行、结果前 200 字、附件只写名字),一次约 24KB,读不完说从哪条消息接着读;两只都只认本项目的会话、只看各会话的根分支(开出去的分支里的话不算),调用方正在跑的这一轮不算;thread_read 同样只读线程的根分支。设置 threads.wakeLeadOnBlocked(缺省关)开着时,线程进 blocked 往项目会话发一句「线程 T<n>(标题)卡住:原因」。契约 threads:board 查询、setStatus 命令(用户标完成或重开)。',
    settings: { version: 1, schema: threadsSettingsSchema },
  },
  activate(api) {
    const tracker = new ThreadsTracker(api, { wakeLeadOnBlocked: () => api.settings.get<ThreadsSettings>().wakeLeadOnBlocked })
    api.sessions.observe(({ sessionId, record }) => tracker.observe(sessionId, record))
    api.stages.transform('environment', (environment) => {
      if (environment.kind !== 'project') return {}
      const text = tracker.boardText(environment.sessionId)
      return text === null ? {} : { promptTurn: [{ key: THREADS_BOARD_BLOCK, text }] }
    })
    const tools = [new ThreadOpenTool(api), new ThreadSendTool(api), new ThreadReadTool(api), new HistorySearchTool(api), new HistoryReadTool(api), new ThreadDoneTool(api), new ThreadBlockedTool(api)]
    for (const tool of tools) api.tools.register(tool)
    api.tools.registerSet({ id: PROJECT_TOOL_SET, members: ['thread_open', 'thread_send', 'thread_read', 'history_search', 'history_read'] })
    api.tools.registerSet({ id: THREAD_TOOL_SET, members: ['thread_done', 'thread_blocked'] })
    const routes = new Hono()
    routes.post('/api/threads/board', zValidator('json', threadsContract.queries.board.input, invalidInput), async (c) => {
      const { sessionId } = c.req.valid('json')
      const project = await api.sessions.get(sessionId)
      if (project.meta.kind !== 'project') throw new ContractError('NOT_A_PROJECT', `会话 ${sessionId} 是 ${project.meta.kind} 会话,不是 project,没有看板`)
      return c.json({ project: { id: sessionId, title: project.meta.title }, threads: await tracker.rows(sessionId) })
    })
    routes.post('/api/threads/setStatus', zValidator('json', threadsContract.commands.setStatus.input, invalidInput), async (c) => {
      const { threadId, state, summary } = c.req.valid('json')
      const thread = await api.sessions.get(threadId)
      if (thread.meta.parentSessionId === undefined) throw new ContractError('NOT_A_THREAD', `会话 ${threadId} 不是项目里的线程(没有父会话)`)
      const data: ThreadDeclarationData = state === 'completed' ? { state, by: 'user', ...(summary === undefined ? {} : { summary }) } : { state, by: 'user' }
      await api.ledger.append(threadId, { type: THREAD_STATUS_RECORD, data })
      await tracker.settled()
      return c.json({ thread: threadRowOf(threadId, await api.sessions.get(threadId), await api.sessions.status(threadId)) })
    })
    api.http.mount(routes, [threadsContract])
  },
})
