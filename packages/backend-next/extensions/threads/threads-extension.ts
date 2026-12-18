import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import { threadsContract } from '@onething/contract/threads'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { HistoryReadTool } from './threads-history-tools.js'
import { PROJECT_SEND_TOOL, PROJECTS_TOOL_SET, ProjectSendTool } from './threads-project-send.js'
import { PROJECTS_BLOCK, projectsBlockText } from './threads-projects-block.js'
import { THREAD_STATUS_RECORD, threadRowOf, type ThreadDeclarationData } from './threads-status.js'
import { PROJECT_TOOL_SET, THREAD_TOOL_SET, ThreadBlockedTool, ThreadDoneTool, ThreadOpenTool, ThreadReadTool, ThreadSendTool } from './threads-tools.js'
import { ThreadsTracker } from './threads-tracker.js'

const THREADS_BOARD_BLOCK = 'threads'

export interface ThreadsSettings extends Record<string, unknown> {
  readonly wakeLeadOnBlocked: boolean
}

const threadsSettingsSchema = z.object({ wakeLeadOnBlocked: z.boolean().default(false) })

const THREAD_ENDING_TOOLS = ['thread_done', 'thread_blocked'] as const

export const threadsExtension = defineExtension({
  manifest: {
    id: 'threads',
    name: '项目线程',
    version: '0.0.0',
    texts: [
      'threads-tool-thread-open.md',
      'threads-tool-thread-send.md',
      'threads-tool-thread-read.md',
      'threads-tool-thread-done.md',
      'threads-tool-thread-blocked.md',
      'threads-tool-history-read.md',
      'threads-tool-project-send.md',
    ],
    description: '项目(project 会话)里的线程(带父的 coding 子会话)与看板。状态只从两处来:核心事实(api.sessions.status 的在跑、待答的卡、上一轮收场)与线程自己的声明(记录 ext/threads/status);判定顺序是 waiting-approval > running > 最近一条用户消息之后的声明(blocked / completed,reopened 作废之前的)> failed > idle。经 api.sessions.observe 看所有会话的账本追加,线程的状态一变发 threads.status 并只让它那个项目的内存重算;project 会话的环境块多一块 threads,一行一个线程(未完成的全列,completed 只列最近 3 条带摘要第一句,blocked / completed 带按桶写的时长)。工具集合 project(thread_open / thread_send / thread_read / history_read,给主聊天)、thread(thread_done / thread_blocked,给线程;线程的工具怎么挑都带着这两只)与 projects(只有 project_send,给渠道会话这类在项目之外的会话)。project_send { project, note? } 把这一轮触发它的用户原话(属于这一轮的几条用户消息,按顺序用空行连起来,附件按路径带上)原样发进那个项目的主聊天,note 写了就在后面空一行加「补充:<note>」;project 按同一个空间里没归档、没删的 project 会话(自己除外)的 id 或标题匹配(别的空间的项目对不上)(先全等、再大小写不敏感全等,零个或多个都答工具错误并列出候选;对上的是别的种类的会话也拒);来源由核心带上,项目的回复按来源自动推回;答「已转给 <标题>,它的回复会自动发回这里」(排队或并进那一轮时如实说)。工具面含 project_send 的会话每轮在 turnSetup 现取一块 projects(瞬态块,和环境块一起记进 run/start、渲进同一段提醒):同一个空间里没归档、没删的项目会话(自己除外)按最近活动排、最多 20 个,每个三行:标题(工作目录)与最近活动时间、线程看板摘要(在跑 / 等授权 / 卡住 / 完成几个,卡住的带短号与原因)、主聊天最近一次最终回复的时间与头一句;没有项目不出块,多出的写一行「N more projects not listed」,文字是英文;全是现成事实,不调模型。会写会话的五只(thread_open 建会话并发第一句、thread_send 往线程发话、thread_done / thread_blocked 往自己的账本记声明、project_send 往项目发话)声明效果 session_write(核心缺省免问),调度时按目标会话串行(thread_send 把短号解析成会话 id 再比,写短号与写会话 id 的认成同一线程;thread_open 之间、同一线程的 done / blocked 之间也串行);两只只读的效果为空。thread_open 建好会话但第一句没发出去时,错误里写明 T<n> 已建、用 thread_send 补。thread_send 发出去时线程正在跑这里发去的一轮就并进去,在跑别处来的一轮就排队,答话如实说「已排队,等它手上这一轮结束后处理」。thread_done / thread_blocked 记完声明,在同一次工具调用里经 api.sessions.notify 往这个线程的来源会话(session/created.origin 那个会话)推一条 status 通知「T<n> 已完成:<摘要头一句>」/「T<n> 卡住:<原因>」,另给线程所属的项目推同样一条(来源就是项目时只推一份,没有来源时只推项目;线程每一轮的回复、要授权、文件通知由核心同样另推一份给项目),推失败记一行 warn、工具照样成功。thread_read 第一行是看板那一行,下面与 history_read 读线程同一种写法与 24KB 截断。history_read 按范围读主聊天或一个线程的原文(从某条消息起或最近几轮,工具调用一行、结果前 200 字、附件只写名字),一次约 24KB,读不完说从哪条消息接着读;它只认本项目的会话、只看各会话的根分支(开出去的分支里的话不算),调用方正在跑的这一轮不算;thread_read 同样只读线程的根分支。设置 threads.wakeLeadOnBlocked(缺省关)开着时,线程进 blocked 往项目会话发一句「线程 T<n>(标题)卡住:原因」。契约 threads:board 查询、setStatus 命令(用户标完成或重开)。',
    settings: { version: 1, schema: threadsSettingsSchema },
    memory: { turn: { [THREADS_BOARD_BLOCK]: '线程看板' } },
  },
  activate(api) {
    const tracker = new ThreadsTracker(api, { wakeLeadOnBlocked: () => api.settings.get<ThreadsSettings>().wakeLeadOnBlocked })
    api.sessions.observe(({ sessionId, record }) => tracker.observe(sessionId, record))
    api.stages.transform('settings', ({ identity }) => (identity.kind === 'coding' && identity.parentId !== null ? { requiredTools: THREAD_ENDING_TOOLS } : {}))
    api.stages.transform('memory', ({ identity }) => {
      if (identity.kind !== 'project') return {}
      const text = tracker.boardText(identity.id)
      return text === null ? {} : { turn: [{ key: THREADS_BOARD_BLOCK, text }] }
    })
    api.stages.transform('turnSetup', async (setup) => {
      if (!setup.task.settings.tools.includes(PROJECT_SEND_TOOL)) return {}
      const text = await projectsBlockText(api, tracker, { id: setup.sessionId, spaceId: setup.task.identity.spaceId })
      return text === null ? {} : { promptEphemeral: [{ key: PROJECTS_BLOCK, text }] }
    })
    const tools = [new ThreadOpenTool(api), new ThreadSendTool(api), new ThreadReadTool(api), new HistoryReadTool(api), new ThreadDoneTool(api), new ThreadBlockedTool(api), new ProjectSendTool(api)]
    for (const tool of tools) api.tools.register(tool)
    api.tools.registerSet({ id: PROJECT_TOOL_SET, members: ['thread_open', 'thread_send', 'thread_read', 'history_read'] })
    api.tools.registerSet({ id: THREAD_TOOL_SET, members: THREAD_ENDING_TOOLS })
    api.tools.registerSet({ id: PROJECTS_TOOL_SET, members: [PROJECT_SEND_TOOL] })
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
