import type { SkillAuto } from '@onething/contract/skills'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { fingerprintOf } from './skills-fingerprint.js'
import type { SkillsSettings } from './skills-settings.js'

export class SkillTrust {
  private last: Promise<void> = Promise.resolve()

  constructor(private readonly api: Pick<ExtensionApi, 'files' | 'settings'>) {}

  fingerprint(dir: string): Promise<string | null> {
    return fingerprintOf(this.api.files, dir)
  }

  covers(dir: string, fingerprint: string | null): boolean {
    return fingerprint !== null && this.api.settings.get<SkillsSettings>().trusted[dir] === fingerprint
  }

  async stateOf(dir: string): Promise<SkillAuto> {
    const fingerprint = await this.fingerprint(dir)
    if (fingerprint === null) return 'unavailable'
    return this.covers(dir, fingerprint) ? 'on' : 'off'
  }

  allow(dir: string, fingerprint: string): Promise<void> {
    return this.change((trusted) => ({ ...trusted, [dir]: fingerprint }))
  }

  revoke(dir: string): Promise<void> {
    return this.change((trusted) => Object.fromEntries(Object.entries(trusted).filter(([key]) => key !== dir)))
  }

  private change(next: (trusted: Readonly<Record<string, string>>) => Record<string, string>): Promise<void> {
    const { settings } = this.api
    const changed = this.last.then(async () => { await settings.patch({ trusted: next(settings.get<SkillsSettings>().trusted) }) })
    this.last = changed.catch(() => undefined)
    return changed
  }
}
