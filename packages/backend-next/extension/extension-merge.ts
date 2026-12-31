import { APPENDABLE_FIELDS, MOVED_FIELDS, MUTABLE_FIELDS, RECORD_FIELDS, type Patch, type Stage, type StageData } from '@onething/contract/stages'

export class ExtensionPatchError extends Error {
  constructor(readonly extensionId: string, readonly stage: Stage, readonly field: string, detail: string) {
    super(`扩展 ${extensionId} 在 ${stage} 阶段改了不能改的字段 ${field}:${detail}`)
    this.name = 'ExtensionPatchError'
  }
}

export class ExtensionConflictError extends Error {
  constructor(readonly stage: Stage, readonly field: string, readonly first: string, readonly second: string) {
    super(`${stage} 阶段的 ${field} 被两只扩展都写了:${first} 之后 ${second} 又写;同一字段只许一只扩展改`)
    this.name = 'ExtensionConflictError'
  }
}

export type WrittenBy = Map<string, string>

const appendedKey = (item: unknown): string => String((item as { id?: unknown; key?: unknown } | null)?.id ?? (item as { key?: unknown } | null)?.key ?? item)

export function mergePatch<S extends Stage>(
  stage: S,
  current: StageData[S],
  patch: Patch<S>,
  writtenBy: WrittenBy,
  extensionId: string,
): { data: StageData[S]; changed: string[] } {
  const mutable = new Set<string>(MUTABLE_FIELDS[stage])
  const appendable = new Set(APPENDABLE_FIELDS[stage] ?? [])
  const records = new Set(RECORD_FIELDS[stage] ?? [])
  const next: Record<string, unknown> = { ...(current as unknown as Record<string, unknown>) }
  const changed: string[] = []
  for (const [field, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue
    if (!mutable.has(field)) throw new ExtensionPatchError(extensionId, stage, field, MOVED_FIELDS[stage]?.[field] ?? '类型上没有开放')
    if (appendable.has(field)) {
      if (!Array.isArray(value)) throw new ExtensionPatchError(extensionId, stage, field, '只能追加,要给数组')
      if (value.length === 0) continue
      next[field] = [...(next[field] as readonly unknown[]), ...value]
      for (const item of value as readonly unknown[]) writtenBy.set(`${field}.${appendedKey(item)}`, extensionId)
      changed.push(field)
      continue
    }
    if (records.has(field)) {
      if (typeof value !== 'object' || value === null) throw new ExtensionPatchError(extensionId, stage, field, '要给对象')
      const existing = { ...(next[field] as Record<string, unknown>) }
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        const owner = writtenBy.get(`${field}.${key}`)
        if (owner !== undefined && owner !== extensionId) throw new ExtensionConflictError(stage, `${field}.${key}`, owner, extensionId)
        writtenBy.set(`${field}.${key}`, extensionId)
        existing[key] = entry
      }
      next[field] = existing
      changed.push(field)
      continue
    }
    const owner = writtenBy.get(field)
    if (owner !== undefined && owner !== extensionId) throw new ExtensionConflictError(stage, field, owner, extensionId)
    writtenBy.set(field, extensionId)
    next[field] = value
    changed.push(field)
  }
  return { data: next as unknown as StageData[S], changed }
}
