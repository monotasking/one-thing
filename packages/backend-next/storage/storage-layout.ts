/**
 * 布局表:store 根目录下每个顶层目录或文件一行,写明归谁、是哪一类、现在是第几版。
 * 核心对象的行写死在这里;扩展的行由清单 `storage` 生成(S0-5 起由宿主合并进来)。
 * 每个批次加自己要的行,不预留。全文件只有数据。
 */

/**
 * 五类加 run:truth 删了就丢用户数据;derived 由 truth 重算,随时可删;blob 内容寻址、被 truth 引用;
 * temp 过程产物;log 排障;run 进程活着才有意义。
 */
export type StoreKind = 'truth' | 'derived' | 'blob' | 'temp' | 'log' | 'run'

export interface LayoutRow {
  /** 相对 store 根的路径,一层,目录不带斜杠。 */
  readonly path: string
  /** `core:<对象>` 或 `ext:<id>`。 */
  readonly owner: string
  readonly kind: StoreKind
  /** 这一行文件格式的当前版本;JSONL 账本的版本记在第一条记录里,JSON 文件记在顶层 `version`。 */
  readonly version: number
  /** 是目录(true)还是单个文件(false)。 */
  readonly dir: boolean
}

export const STORE_LAYOUT = [
  // 会话账本与它的 blob:sessions/<id>/ledger.jsonl、sessions/<id>/blobs/<hash>
  { path: 'sessions', owner: 'core:session', kind: 'truth', version: 1, dir: true },
  // 会话列表的派生索引:缺了或坏了从 sessions/ 全扫重建
  { path: 'sessions-index.json', owner: 'core:session', kind: 'derived', version: 1, dir: false },
  // 原子写的临时文件与别的过程产物
  { path: 'tmp', owner: 'core:storage', kind: 'temp', version: 1, dir: true },
] as const satisfies readonly LayoutRow[]

export type LayoutPath = (typeof STORE_LAYOUT)[number]['path']

export function layoutRow(path: LayoutPath): LayoutRow {
  const row = STORE_LAYOUT.find((r) => r.path === path)
  if (!row) throw new Error(`布局表里没有这一行:${path}`)
  return row
}
