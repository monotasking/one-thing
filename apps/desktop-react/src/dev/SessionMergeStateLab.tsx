import { useLayoutEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { Ellipsis } from '../components/icons'
import { useT } from '../i18n'
import { IconButton } from '../ui/IconButton'
import { SessionRow } from '../expose/components/SessionRow'
import { SessionActionsMenu } from '../expose/components/SessionActionsMenu'
import s from './SessionMergeStateLab.module.css'

/**
 * **合并 session item 的状态样例**(dev 工具,不进产品外壳)。
 *
 * 入口:`?session-merge-state-lab`。
 *
 * 这一版不是“几个候选”,而是把**同一套设计**的每个状态画出来：
 *  · 默认 / hover；
 *  · 选中（左格焦点 / 右格焦点）；
 *  · 菜单（真的 `SessionActionsMenu`，里面有「拆开合并」）；
 *  · 拆开之后（两条普通 `SessionRow`）。
 *
 * 设计约束：单行、无状态徽、无最近消息、无卡片；只有双窗标记、分隔线、
 * 当前项左侧 rail、焦点下划线四件结构信号。
 */

type Side = 'left' | 'right'
type Point = { x: number; y: number }

const LEFT = '分屏会话合并UI调整'
const RIGHT = 'Obsidian快速创建…'
const NORMAL = ['第三个未合并会话', '重构 provider 抽象']

const noop = () => undefined

export function SessionMergeStateLab() {
  const t = useT()
  const menuTrigger = useRef<HTMLDivElement>(null)
  const [menuAt, setMenuAt] = useState<Point | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useLayoutEffect(() => {
    const r = menuTrigger.current?.getBoundingClientRect()
    if (r) setMenuAt({ x: Math.round(r.left), y: Math.round(r.bottom) })
  }, [])

  const rowProps = (id: string, title: string) => ({
    id,
    title,
    kind: 'chat' as const,
    projectName: null,
    query: '',
    depth: 0 as const,
    level: 2,
    expandable: false,
    expanded: false,
    current: false,
    openState: null,
    active: false,
    menuOpen: false,
    renaming: false,
    showProject: false,
    t,
    onEnter: noop,
    onToggleRoom: noop,
    onDragPointerDown: noop,
    onRestore: noop,
    onRenameCommit: noop,
    onRenameCancel: noop,
  })

  const MergeItem = ({
    state,
    focus = 'left',
    triggerRef,
  }: {
    state: 'rest' | 'hover' | 'selected'
    focus?: Side
    triggerRef?: Ref<HTMLDivElement>
  }) => (
    <div
      className={s.mergeItem}
      data-state={state}
      data-focus={focus}
      role="treeitem"
      aria-selected={state === 'selected'}
    >
      <span className={s.glyphSpace} aria-hidden="true" />
      <span className={s.half} data-side="left">
        <span className={s.title}>{LEFT}</span>
        <span className={s.focusLine} aria-hidden="true" />
      </span>
      <span className={s.seam} aria-hidden="true" />
      <span className={s.half} data-side="right">
        <span className={s.title}>{RIGHT}</span>
        <span className={s.focusLine} aria-hidden="true" />
      </span>
      <div ref={triggerRef} className={s.action}>
        <IconButton
          icon={Ellipsis}
          size="xs"
          tip={false}
          label={t('expose.rowMenu')}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenuAt({ x: Math.round(r.left), y: Math.round(r.bottom) })
          }}
        />
      </div>
    </div>
  )

  return (
    <div className={s.page}>
      <header className={s.bar}>
        <div className={s.barHead}>
          <h1 className={s.title}>合并 Session item · 状态样例</h1>
          <span className={s.tag}>?session-merge-state-lab</span>
        </div>
        <p className={s.lede}>
          同一套设计的四种状态：默认 / hover / 选中（左焦点、右焦点）/ 菜单 / 拆开后。
          单行，不显示状态与最近消息。
        </p>
      </header>

      <section className={s.grid}>
        <article className={s.card}>
          <div className={s.cardHead}><h2>默认</h2><p>无边框、无阴影，双窗标记最淡。</p></div>
          <div className={s.sidebar} role="tree" aria-label="默认">
            <div className={s.groupLabel}>今天</div>
            <SessionRow {...rowProps('rest-1', NORMAL[0])} />
            <MergeItem state="rest" focus="left" />
            <SessionRow {...rowProps('rest-2', NORMAL[1])} />
          </div>
        </article>

        <article className={s.card}>
          <div className={s.cardHead}><h2>Hover</h2><p>只换背景；分隔与标题略微加深，不出现边框。</p></div>
          <div className={s.sidebar} role="tree" aria-label="Hover">
            <div className={s.groupLabel}>今天</div>
            <SessionRow {...rowProps('hover-1', NORMAL[0])} />
            <MergeItem state="hover" focus="left" />
            <SessionRow {...rowProps('hover-2', NORMAL[1])} />
          </div>
        </article>

        <article className={s.card}>
          <div className={s.cardHead}><h2>选中 · 左格焦点</h2><p>左侧一条 accent rail；A 标题下一条短下划线。</p></div>
          <div className={s.sidebar} role="tree" aria-label="选中左格">
            <div className={s.groupLabel}>今天</div>
            <SessionRow {...rowProps('sel-l-1', NORMAL[0])} />
            <MergeItem state="selected" focus="left" />
            <SessionRow {...rowProps('sel-l-2', NORMAL[1])} />
          </div>
        </article>

        <article className={s.card}>
          <div className={s.cardHead}><h2>选中 · 右格焦点</h2><p>同一行，下划线移到 B；其他都不动。</p></div>
          <div className={s.sidebar} role="tree" aria-label="选中右格">
            <div className={s.groupLabel}>今天</div>
            <SessionRow {...rowProps('sel-r-1', NORMAL[0])} />
            <MergeItem state="selected" focus="right" />
            <SessionRow {...rowProps('sel-r-2', NORMAL[1])} />
          </div>
        </article>
      </section>

      <section className={s.menuCard}>
        <div className={s.cardHead}>
          <h2>菜单：拆开合并</h2>
          <p>`⋯` / 右键打开同一张菜单；「拆开合并」是唯一取消合并关系的入口。</p>
        </div>
        <div className={s.menuBody}>
          <div className={s.sidebar} role="tree" aria-label="菜单">
            <div className={s.groupLabel}>今天</div>
            <MergeItem state="selected" focus="left" triggerRef={menuTrigger} />
          </div>
          <div className={s.menuNote}>
            <b>拆开合并</b>只取消合并关系，不删会话；分屏正开着时保留左格，右格回列表。
            {message && <span className={s.message}>{message}</span>}
          </div>
        </div>
      </section>

      <section className={s.menuCard}>
        <div className={s.cardHead}>
          <h2>拆开之后</h2>
          <p>两条普通 `SessionRow`，行高 / 字号 / hover 全部回到普通会话。</p>
        </div>
        <div className={s.sidebar} role="tree" aria-label="拆开之后">
          <div className={s.groupLabel}>今天</div>
          <SessionRow {...rowProps('split-1', LEFT)} />
          <SessionRow {...rowProps('split-2', RIGHT)} />
          <SessionRow {...rowProps('split-3', NORMAL[1])} />
        </div>
      </section>

      {menuAt && (
        <SessionActionsMenu
          sessionId="merge-state"
          title={LEFT}
          isPinned={false}
          openState="shown"
          x={menuAt.x}
          y={menuAt.y}
          onClose={() => setMenuAt(null)}
          onUnmerge={() => {
            setMenuAt(null)
            setMessage('已拆开：两条会话回到各自独立。')
          }}
          actions={{
            togglePin: noop,
            rename: noop,
            archive: noop,
            remove: noop,
            unmerge: () => {
              setMenuAt(null)
              setMessage('已拆开：两条会话回到各自独立。')
            },
          }}
        />
      )}
    </div>
  )
}
