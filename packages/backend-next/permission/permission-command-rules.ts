import path from 'node:path'
import { canonicalPath } from './permission-canonical-path.js'
import type { PermissionSettingsAccess } from './permission-settings.js'

export interface CommandRules {
  readonly allowed: readonly string[]
  remember(classes: readonly string[]): Promise<void>
}

const NO_WORKDIR_COMMAND_RULES: CommandRules = {
  allowed: [],
  remember: () => Promise.reject(new Error('这个会话没有工作目录,命令规则按工作目录记,记不住')),
}

export class CommandRuleBook {
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly settings: PermissionSettingsAccess) {}

  async of(workdir: string | null): Promise<CommandRules> {
    if (workdir === null) return NO_WORKDIR_COMMAND_RULES
    const real = await canonicalPath(path.resolve(workdir))
    return { allowed: this.settings.get().commandRules[real] ?? [], remember: (classes) => this.remember(real, classes) }
  }

  private remember(realWorkdir: string, classes: readonly string[]): Promise<void> {
    const write = this.writes.then(() => this.write(realWorkdir, classes))
    this.writes = write.catch(() => undefined)
    return write
  }

  private async write(realWorkdir: string, classes: readonly string[]): Promise<void> {
    const rules = this.settings.get().commandRules
    const known = rules[realWorkdir] ?? []
    const added = [...new Set(classes)].filter((name) => !known.includes(name))
    if (added.length === 0) return
    await this.settings.patch({ commandRules: { ...rules, [realWorkdir]: [...known, ...added] } })
  }
}
