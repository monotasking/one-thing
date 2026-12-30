import type { ExtensionApi } from '@onething/backend-next/extension'

const REASON_CHARS = 200

export class StopNotices {
  private latestSession: string | null = null
  private waiting: string[] = []

  constructor(private readonly api: Pick<ExtensionApi, 'sessions' | 'log'>) {}

  seen(sessionId: string): void {
    this.latestSession = sessionId
    for (const text of this.waiting.splice(0)) this.post(sessionId, text)
  }

  stopped(id: string, problem: string): void {
    const text = `扩展 ${id} 出错,已经停掉,不再自动运行。想接着用,可以让 AI 修好它。原因:${problem.split('\n')[0].slice(0, REASON_CHARS)}`
    if (this.latestSession === null) this.waiting.push(text)
    else this.post(this.latestSession, text)
  }

  private post(sessionId: string, text: string): void {
    this.api.sessions.notify(sessionId, { text }).catch((err: unknown) => { this.api.log.warn('stop notice could not be posted', { sessionId, err }) })
  }
}
