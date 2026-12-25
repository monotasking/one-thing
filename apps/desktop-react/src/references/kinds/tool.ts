import { useMemo } from 'react'
import { Wrench } from '../../components/icons'
import { toolCatalogBackend, type ConnectorEntry, type ToolCatalog } from '../../data/tool-catalog'
import { t } from '../../i18n'
import { registerReferenceKind } from '../registry'
import s from '../ReferenceChip.module.css'
import type { RefTag } from '@shared/references/ref-tag'
import type { PickContext, PickResult, ReferenceKind, RowSpec } from '../kind'

export interface ToolRef {
  readonly kind: 'tool'
  readonly name: string
}

const MAX_HITS = 50

const noCatalog = (): ToolCatalog | undefined => undefined

export function matchesTool(name: string, query: string): boolean {
  const target = name.toLowerCase()
  let at = 0
  for (const char of query.toLowerCase()) {
    at = target.indexOf(char, at)
    if (at < 0) return false
    at += 1
  }
  return true
}

export function connectorHitsOf(catalog: ToolCatalog | undefined, query: string): ConnectorEntry[] {
  return (catalog?.connectors ?? []).filter(({ id, name }) => matchesTool(id, query) || matchesTool(name, query)).slice(0, MAX_HITS)
}

function useConnectorCandidates({ active, query, sessionId }: PickContext): PickResult<ConnectorEntry> {
  const slot = toolCatalogBackend().catalog
  const useCatalog = slot?.useCatalog ?? noCatalog
  const catalog = useCatalog(sessionId, active)
  const hits = useMemo(() => (active ? connectorHitsOf(catalog, query) : []), [active, catalog, query])
  return { hits, status: active && sessionId && slot && catalog === undefined ? 'loading' : 'ready' }
}

export function connectorRow(hit: ConnectorEntry): RowSpec {
  return { primary: hit.name, secondary: t('toolCatalog.setSize', { count: hit.actions }) }
}

export const toolReferenceKind: ReferenceKind<ConnectorEntry, ToolRef> = {
  id: 'tool',

  source: {
    trigger: '@',
    group: { key: 'toolCatalog.group' },
    hint: 'composer.hintFile',
    useQuery: useConnectorCandidates,
    row: connectorRow,
  },

  draft: {
    toRef: (hit) => ({ kind: 'tool', name: hit.id }),
    token: (ref) => `@${ref.name}`,
  },

  tag: {
    type: 'tool',
    toRef: (tag: RefTag) => {
      const name = tag.attrs.name?.trim()
      return name ? { kind: 'tool', name } : null
    },
    toTag: (ref) => ({ type: 'tool', attrs: { name: ref.name } }),
  },

  render: (ref) => ({
    className: s.ref,
    dataKind: 'tool',
    icon: Wrench,
    iconClassName: s.refIcon,
    label: ref.name,
    labelClassName: s.refName,
    clickable: false,
  }),
}

registerReferenceKind(toolReferenceKind, import.meta.hot)
