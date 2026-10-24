export type StoreKind = 'truth' | 'derived' | 'blob' | 'temp' | 'log' | 'run'

export interface LayoutRow {

  readonly path: string

  readonly owner: string
  readonly kind: StoreKind

  readonly version: number

  readonly dir: boolean
}

export const STORE_LAYOUT = [

  { path: 'sessions', owner: 'core:session', kind: 'truth', version: 1, dir: true },

  { path: 'sessions-index.json', owner: 'core:session', kind: 'derived', version: 3, dir: false },

  { path: 'sessions-relayed.json', owner: 'core:session', kind: 'derived', version: 1, dir: false },

  { path: 'spaces.json', owner: 'core:space', kind: 'truth', version: 1, dir: false },

  { path: 'spaces', owner: 'core:space', kind: 'truth', version: 1, dir: true },

  { path: 'inbox', owner: 'core:inbox', kind: 'truth', version: 1, dir: true },

  { path: 'jobs', owner: 'core:job', kind: 'truth', version: 1, dir: true },

  { path: 'jobs-index.json', owner: 'core:job', kind: 'derived', version: 2, dir: false },

  { path: 'ext', owner: 'core:extension', kind: 'truth', version: 1, dir: true },

  { path: 'extension-health.json', owner: 'core:extension', kind: 'truth', version: 1, dir: false },

  { path: 'settings.json', owner: 'core:settings', kind: 'truth', version: 1, dir: false },

  { path: 'credentials.json', owner: 'core:credentials', kind: 'truth', version: 1, dir: false },

  { path: 'credentials-master.key', owner: 'core:credentials', kind: 'truth', version: 1, dir: false },

  { path: 'tmp', owner: 'core:storage', kind: 'temp', version: 1, dir: true },
  { path: 'run', owner: 'core:http-server', kind: 'run', version: 1, dir: true },
  { path: 'log', owner: 'core:logging', kind: 'log', version: 1, dir: true },
] as const satisfies readonly LayoutRow[]

export type LayoutPath = (typeof STORE_LAYOUT)[number]['path']

export function layoutRow(path: LayoutPath): LayoutRow {
  const row = STORE_LAYOUT.find((r) => r.path === path)
  if (!row) throw new Error(`布局表里没有这一行:${path}`)
  return row
}
