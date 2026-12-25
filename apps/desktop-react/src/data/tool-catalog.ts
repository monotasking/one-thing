import { chooseBackend } from './backends'
import { nextToolCatalog } from './next/tool-catalog-next'


export interface ToolCatalogEntry {
  readonly name: string
  readonly description: string
  readonly origin: string
  readonly onSurface: boolean
}

export interface ConnectorEntry {
  readonly id: string
  readonly name: string
  readonly actions: number
}

export interface ToolCatalog {
  readonly items: readonly ToolCatalogEntry[]
  readonly connectors: readonly ConnectorEntry[]
}

export interface ToolCatalogSlot {
  readonly useCatalog: (sessionId: string, active: boolean) => ToolCatalog | undefined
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
