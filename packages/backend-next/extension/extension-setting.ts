import type { ModelChoice, TaskIdentity } from '@onething/contract/stages'

export interface SettingPlace {
  readonly identity: TaskIdentity
  readonly workdir: string | null
  readonly model: ModelChoice | null
}

export interface SessionSetting<Value = unknown> {
  readonly key: string
  readonly label: string
  readonly required?: true
  readonly keptByFork?: true
  readonly contributable?: true
  check(value: unknown, place: SettingPlace): Value | Promise<Value>
  summary(value: Value): string
}
