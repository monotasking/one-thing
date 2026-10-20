import type { CommandSandbox, SandboxedCommand, SandboxRules } from '@onething/backend-next/permission'

export interface FakeWrap {
  readonly command: string
  readonly rules: SandboxRules
  readonly commandId: string
}

export class FakeSandbox implements CommandSandbox {
  readonly wraps: FakeWrap[] = []
  readonly finishes: { readonly commandId: string; readonly failed: boolean }[] = []
  readonly blocked = new Map<string, readonly string[]>()
  disposed = false
  stopsAfterChecks: number | null = null
  private checks = 0

  constructor(public on = true) {}

  available(): boolean {
    this.checks += 1
    if (this.stopsAfterChecks !== null && this.checks > this.stopsAfterChecks) this.on = false
    return this.on
  }

  wrap(command: string, rules: SandboxRules, commandId: string): Promise<SandboxedCommand> {
    this.wraps.push({ command, rules, commandId })
    return Promise.resolve({
      command,
      finished: (failed) => {
        this.finishes.push({ commandId, failed })
        return Promise.resolve(this.blocked.get(commandId) ?? [])
      },
    })
  }

  dispose(): Promise<void> {
    this.disposed = true
    return Promise.resolve()
  }
}
