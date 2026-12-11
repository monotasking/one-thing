import { chooseBackend } from './backends'
import type { Mutation } from './kernel'
import { nextToolCatalog } from './next/tool-catalog-next'


export interface ToolCatalogEntry {
  readonly name: string
  readonly kind: 'tool' | 'set'
  readonly description: string
  readonly origin: string
  readonly members: readonly string[]
  readonly onDemand: boolean
  readonly onSurface: boolean
  readonly loaded: boolean
}

export interface ToolCatalog {
  readonly loadable: boolean
  readonly items: readonly ToolCatalogEntry[]
}

export interface ToolLoad {
  readonly sessionId: string
  readonly names: readonly string[]
}

export interface ToolCatalogSlot {
  readonly useCatalog: (sessionId: string, active: boolean) => ToolCatalog | undefined
  readonly load: Mutation<ToolLoad, void>
}

export interface ToolCatalogBackend {
  readonly catalog?: ToolCatalogSlot
}

const NONE: ToolCatalogBackend = {}

const legacyCatalog = (): ToolCatalogBackend => NONE
const nextCatalog = (): ToolCatalogBackend => nextToolCatalog()

export function toolCatalogBackend(): ToolCatalogBackend {
  return chooseBackend({ legacy: legacyCatalog, next: nextCatalog })
}
