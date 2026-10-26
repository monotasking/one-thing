import { useMemo } from 'react'
import { Wrench } from '../../components/icons'
import { toolCatalogBackend, type ToolCatalog, type ToolCatalogEntry } from '../../data/tool-catalog'
import { t } from '../../i18n'
import { registerReferenceKind } from '../registry'
import s from '../ReferenceChip.module.css'
import type { RefTag } from '@shared/references/ref-tag'
import type { PickContext, PickResult, ReferenceKind, RowSpec } from '../kind'

/**
 * **按需工具**(10-26)。`@` 抽屉里「工具」那一组:列出这条会话能点名加载的按需工具与工具集合(一台连接器的全部工具),
 * 选中就加载(从下一次请求起 AI 就能用,加载了一直在),同时在输入框里落一枚工具记号 —— 这句话发出去之后,它在气泡里
 * 留着,就是「这条会话里点名加载过它」的那个标记;再开 `@` 抽屉时加载过的那几行写「已加载」。
 *
 * ── 五格里它有哪几格 ─────────────────────────────────────────────────────
 *  · 拾取:`@` 下的一组,数据从数据层的工具目录来(`data/tool-catalog.ts`,新后端的 `session.tools`);这台后端没有按需工具
 *    (旧后端)或这条会话不能按需加载(对话规则里没有「按需加载工具」)时一行都没有,组不出现;草稿态(还没有会话)同样。
 *  · 落稿:选中那一下先点名加载(`draft.onPick` 答 false = 照常落记号),记号是那个名字。
 *  · 线上:`<ref type="tool" name="…"/>`(`tag`),AI 读得到「用户点名了这只工具」;认回来画同一枚记号。
 *  · 呈现:扳手图标 + 名字,不可点(它是已经发生过的事,不是能打开的东西)。
 *
 * 加一组从 `@` 进来的东西,抽屉、输入框、气泡一个字不改:这只模块 + `references/index.ts` 一行。
 */

/** 抽屉里的一条候选:目录那一项,带着它属于哪条会话(选中时要往那条会话点名)。 */
export interface ToolHit extends ToolCatalogEntry {
  readonly sessionId: string
}

export interface ToolRef {
  readonly kind: 'tool'
  readonly name: string
}

/** 一组最多列这么多行(连接器多的时候,剩下的靠打字收窄)。 */
const MAX_HITS = 50

const noCatalog = (): ToolCatalog | undefined => undefined

/** 名字里按顺序出现查询的每个字(不分大小写)。空查询全中。 */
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

/** 目录 → 这一组的候选:只要按需的,按查询收窄,封顶。 */
export function toolHitsOf(catalog: ToolCatalog | undefined, query: string, sessionId: string): ToolHit[] {
  if (!catalog?.loadable) return []
  return catalog.items
    .filter((item) => item.onDemand && matchesTool(item.name, query))
    .slice(0, MAX_HITS)
    .map((item) => ({ ...item, sessionId }))
}

function useToolCandidates(ctx: PickContext): PickResult<ToolHit> {
  const { active, query, sessionId } = ctx
  const useCatalog = toolCatalogBackend().catalog?.useCatalog ?? noCatalog
  const catalog = useCatalog(sessionId, active)
  const hits = useMemo(() => (active ? toolHitsOf(catalog, query, sessionId) : []), [active, catalog, query, sessionId])
  return { hits, status: active && sessionId && catalog === undefined && toolCatalogBackend().catalog ? 'loading' : 'ready' }
}

export function toolRow(hit: ToolHit): RowSpec {
  return {
    primary: hit.name,
    secondary: hit.kind === 'set' ? t('toolCatalog.setSize', { count: hit.members.length }) : hit.description,
    meta: hit.loaded ? t('toolCatalog.loaded') : undefined,
  }
}

export const toolReferenceKind: ReferenceKind<ToolHit, ToolRef> = {
  id: 'tool',

  source: {
    trigger: '@',
    group: { key: 'toolCatalog.group' },
    hint: 'toolCatalog.hint',
    useQuery: useToolCandidates,
    row: toolRow,
  },

  draft: {
    toRef: (hit) => ({ kind: 'tool', name: hit.name }),
    token: (ref) => `@${ref.name}`,
    onPick: (hit) => {
      const slot = toolCatalogBackend().catalog
      if (slot && !hit.loaded) void slot.load.run({ sessionId: hit.sessionId, names: [hit.name] })
      return false
    },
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
