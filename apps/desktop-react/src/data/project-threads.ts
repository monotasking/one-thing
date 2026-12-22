import { chooseBackend } from './backends'
import { NextProjectThreads } from './next/project-threads-next'
import type { SidebarOutcome } from './sessions-sidebar'

export interface ProjectThreadsBackend {
  setStatus(threadId: string, state: 'completed' | 'reopened'): Promise<SidebarOutcome>
  answer(threadId: string, title: string | null, decision: 'allow' | 'deny'): Promise<SidebarOutcome>
  send(threadId: string, text: string): Promise<SidebarOutcome>
}

const nextThreads = (): ProjectThreadsBackend => new NextProjectThreads()

export function projectThreads(): ProjectThreadsBackend | undefined {
  return chooseBackend<ProjectThreadsBackend>({ next: nextThreads })
}
