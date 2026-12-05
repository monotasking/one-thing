import { createHash } from 'node:crypto'
import { iconPackInputSchema, iconPackSchema, type IconPack, type IconPackInput, type IconPackSummary } from '@onething/contract/icons'

export const BUILTIN_ICON_PACK: IconPack = {
  id: 'builtin',
  name: 'Onething',
  revision: 'builtin',
  slots: {},
}

export interface IconPackHost {
  register(pack: IconPackInput): () => void
  readonly [key: string]: unknown
}

function messageOf(error: { readonly issues: ReadonlyArray<{ readonly path: ReadonlyArray<PropertyKey>; readonly message: string }> }): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '图标包'}:${issue.message}`).join(';')
}

export function normalizeIconPack(input: IconPackInput): IconPack {
  const parsed = iconPackInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(`图标包不合法:${messageOf(parsed.error)}`)
  return iconPackSchema.parse({ ...parsed.data, revision: revisionOf(parsed.data) })
}

export function revisionOf(pack: IconPackInput): string {
  const slots = Object.keys(pack.slots).sort().map((slot) => [slot, pack.slots[slot]])
  return createHash('sha256').update(JSON.stringify({ id: pack.id, name: pack.name, slots })).digest('hex').slice(0, 16)
}

export function summaryOf(pack: IconPack): IconPackSummary {
  return { id: pack.id, name: pack.name, revision: pack.revision, slotCount: Object.keys(pack.slots).length }
}
