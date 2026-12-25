import { appKeyOf, type ComputerSettings } from './computer-settings.js'

export type ComputerGrantLevel = 'view' | 'act'

export interface ComputerGrantStore {
  settings(): ComputerSettings
  patch(patch: Partial<ComputerSettings>): Promise<void>
}

/**
 * 谁可以不问就看 / 操作哪个 app:本会话里点过「允许」的记在内存里(会话 × app);
 * 「以后不再问」写进 computer 自己的设置。操作的授权也算查看的授权。
 */
export class ComputerGrants {
  private readonly bySession = new Map<string, Map<string, ComputerGrantLevel>>()

  constructor(private readonly store: ComputerGrantStore) {}

  granted(sessionId: string, app: string, level: ComputerGrantLevel): boolean {
    const key = appKeyOf(app)
    const settings = this.store.settings()
    if (settings.alwaysAct.includes(key)) return true
    if (level === 'view' && settings.alwaysView.includes(key)) return true
    const session = this.bySession.get(sessionId)?.get(key)
    return session === 'act' || session === level
  }

  grantForSession(sessionId: string, app: string, level: ComputerGrantLevel): void {
    const key = appKeyOf(app)
    const session = this.bySession.get(sessionId) ?? new Map<string, ComputerGrantLevel>()
    if (session.get(key) !== 'act') session.set(key, level)
    this.bySession.set(sessionId, session)
  }

  async grantAlways(app: string, level: ComputerGrantLevel): Promise<void> {
    const key = appKeyOf(app)
    const settings = this.store.settings()
    const field = level === 'act' ? 'alwaysAct' : 'alwaysView'
    if (settings[field].includes(key)) return
    await this.store.patch({ [field]: [...settings[field], key] })
  }

  async revoke(app: string): Promise<void> {
    const key = appKeyOf(app)
    const settings = this.store.settings()
    for (const session of this.bySession.values()) session.delete(key)
    await this.store.patch({ alwaysView: settings.alwaysView.filter((one) => one !== key), alwaysAct: settings.alwaysAct.filter((one) => one !== key) })
  }

  always(): { readonly view: readonly string[]; readonly act: readonly string[] } {
    const settings = this.store.settings()
    return { view: settings.alwaysView, act: settings.alwaysAct }
  }

  forgetSession(sessionId: string): void {
    this.bySession.delete(sessionId)
  }
}
