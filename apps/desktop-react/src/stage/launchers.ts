import type { ReactNode } from 'react'
import type { ContentRef } from '../workbench/kinds'

export interface StageLauncher {
  open(): void | Promise<void>
  create?(leafId?: string): Promise<unknown>
  dragRef?(): ContentRef | null
  residentKind: string
  MenuRows?: (props: { onDone: () => void; leafId?: string }) => ReactNode
}

export interface LauncherHot {
  dispose(cb: () => void): void
}

const REGISTRY = new Map<string, StageLauncher>()

export function registerStageLauncher(
  id: string,
  launcher: StageLauncher,
  hot?: LauncherHot,
): () => void {
  const now = REGISTRY.get(id)
  if (now && now !== launcher) throw new Error(`stage launcher 重复注册:${id}`)
  REGISTRY.set(id, launcher)
  const off = () => {
    if (REGISTRY.get(id) === launcher) REGISTRY.delete(id)
  }
  hot?.dispose(off)
  return off
}

export function stageLauncherOf(id: string): StageLauncher | undefined {
  return REGISTRY.get(id)
}

export function itemIdOfResidentKind(kind: string): string | null {
  for (const [id, launcher] of REGISTRY) if (launcher.residentKind === kind) return id
  return null
}

export function resetStageLaunchers(): void {
  REGISTRY.clear()
}
