import { chooseBackend } from './backends'
import { NextProjectThreads } from './next/project-threads-next'
import type { SidebarOutcome } from './sessions-sidebar'

/**
 * **项目里的线程:界面上能替人做的那一件**(10-25 方案一;契约 `threads.setStatus`,正本
 * `docs/design/rewrite-2026-10/project.md` §2)。
 *
 * 抽屉的线程页里有两颗钮:卡住的线程「标为完成」、完成的线程「重新打开」。两件都是**人**在界面上写一条声明
 * (`ext/threads/status { by: user }`);线程的状态之后怎么变、看板与侧栏的亮点怎么跟,全在新会话列表那份数据层里
 * (它订着 `threads.status` 信号,随后重拉那个项目的看板补准摘要),这里不碰那份数据 —— 只交写路。
 *
 * 它是一门**只有新实现**的业务(旧后端没有项目这回事):挑的那一下走 `chooseBackend` 的 `NextOnlyChoice` 形,
 * 旧后端下答 `undefined`,调用方不画那两颗钮。判据仍只在 `data/backends.ts` 那一处。
 *
 * 失败是**返回值**而不是抛出(与 `SidebarOutcome` 同一条接缝纪律):`code` 是后端的错误码,`message` 是原话。
 */
export interface ProjectThreadsBackend {
  /** `completed` = 标为完成;`reopened` = 重新打开(之前的声明作废,线程回到按事实推的状态)。 */
  setStatus(threadId: string, state: 'completed' | 'reopened'): Promise<SidebarOutcome>
}

/** 模块级常量工厂(`chooseBackend` 按工厂身份记住造出来的那一份;这一份没有订阅,不需要 HMR dispose)。 */
const nextThreads = (): ProjectThreadsBackend => new NextProjectThreads()

/** 新后端那一份;旧后端下答 `undefined`。只许在连通之后问。 */
export function projectThreads(): ProjectThreadsBackend | undefined {
  return chooseBackend<ProjectThreadsBackend>({ next: nextThreads })
}
