import { skillsRouter } from '@shared/ipc/skills'
import type { GetSkillsResponse } from '@shared/ipc/skills'
import { openLocalPath } from '../platform/host'

export interface SkillsPort {
  ready(): Promise<unknown>
  getAll(workingDirectory: string | null): Promise<GetSkillsResponse>
  openDirectory?(skillId: string): Promise<{ success: boolean; error?: string }>
}

let port: SkillsPort | undefined

export function configureSkillsPort(next: SkillsPort | undefined): void {
  port = next
}

async function realPort(): Promise<SkillsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const skillsApi = client.api(skillsRouter)
  return {
    ready: () => whenConnected(),
    getAll: (workingDirectory) =>
      skillsApi.getAll(workingDirectory ? { workingDirectory } : {}),
    openDirectory: async (skillId) => {
      const answer = await skillsApi.directoryPath({ skillId })
      if (!answer.success || !answer.path) return { success: false, ...(answer.error ? { error: answer.error } : {}) }
      const outcome = await openLocalPath(answer.path)
      if (outcome.ok) return { success: true }
      return { success: false, error: outcome.reason === 'failed' ? outcome.error : 'this client cannot open local folders' }
    },
  }
}

let pending: Promise<SkillsPort> | undefined

export function skillsPort(): Promise<SkillsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
