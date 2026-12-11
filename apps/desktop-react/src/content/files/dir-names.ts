import { baseNameOf } from '../../data/files-source'
import { flattenContent, refId } from '../../workbench/kinds'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf } from '../../workbench/tree'
import { DIR_KIND } from '../kinds/dir-ref'


export function parentNameOf(path: string): string {
  const at = path.replace(/\/+$/, '').lastIndexOf('/')
  if (at <= 0) return ''
  return baseNameOf(path.slice(0, at))
}

export function disambiguate(path: string, all: readonly string[]): string {
  const name = baseNameOf(path)
  if (!name) return path
  const clashes = all.filter((other) => other !== path && baseNameOf(other) === name)
  if (clashes.length === 0) return name
  const parent = parentNameOf(path)
  return parent ? `${name} · ${parent}` : path
}

export function openDirRoots(): string[] {
  const { regions } = useWorkbenchStore.getState()
  const out = new Set<string>()
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) {
      for (const tab of leaf.tabs) {
        for (const part of flattenContent(tab)) {
          if (part.kind === DIR_KIND) out.add(part.key)
        }
      }
    }
  }
  return [...out]
}

export function disambiguatedDirName(path: string): string {
  return disambiguate(path, openDirRoots())
}

export const dirRefId = (path: string): string => refId({ kind: DIR_KIND, key: path })
