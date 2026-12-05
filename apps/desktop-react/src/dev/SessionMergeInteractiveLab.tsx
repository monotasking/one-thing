import { useRef, useState } from 'react'
import { Ellipsis } from '../components/icons'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { SessionRow } from '../expose/components/SessionRow'
import { SessionActionsMenu } from '../expose/components/SessionActionsMenu'
import s from './SessionMergeInteractiveLab.module.css'

/**
 * **合并 session item 的可交互样例**(dev 工具,不进产品外壳)。
 *
 * 入口:`?session-merge-interactive-lab`。
 *
 * 这里不是静态状态图：可以真的点。
 *  · 点 C：切到 C 单会话；
 *  · 点合并项：切回 A+B；
 *  · 点主区域的 A/B pane：切焦点，合并项的焦点下划线跟着走；
 *  · 点合并项的 ⋯ / 右键：打开真的 `SessionActionsMenu`；
 *  · 点「拆开合并」：合并项拆成两条普通 session，主区域保留 A；
 *  · 点「重新合并」：把 A+B 恢复成一个合并项。
 */

type View = 'group' | 'c' | 'left' | 'right' | 'other'
type Side = 'left' | 'right'
type Point = { x: number; y: number }

const LEFT = '分屏会话合并UI调整'
const RIGHT = 'Obsidian快速创建…'
const C = '第三个未合并会话'
const OTHER = '重构 provider 抽象'

const noop = () => undefined

export function SessionMergeInteractiveLab() {
  const t = useT()
  const [view, setView] = useState<View>('group')
  const [focus, setFocus] = useState<Side>('left')
  const [merged, setMerged] = useState(true)
  const [menuAt, setMenuAt] = useState<Point | null>(null)
  const [note, setNote] = useState('点合并项 / C / 主区域的两半。')
  const menuTrigger = useRef<HTMLDivElement>(null)

  const openMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const r = menuTrigger.current?.getBoundingClientRect()
    if (!r) return
    setMenuAt({ x: Math.round(r.left), y: Math.round(r.bottom) })
  }

  const rowProps = (id: string, title: string, selected: boolean, onEnter: () => void) => ({
    id,
    title,
    kind: 'chat' as const,
    projectName: null,
    query: '',
    depth: 0 as const,
    level: 2,
    expandable: false,
    expanded: false,
    current: selected,
    openState: null,
    active: false,
    menuOpen: false,
    renaming: false,
    showProject: false,
    t,
    onEnter,
    onToggleRoom: noop,
    onDragPointerDown: noop,
    onRestore: noop,
    onRenameCommit: noop,
    onRenameCancel: noop,
  })

  const unmerge = () => {
    setMerged(false)
    setMenuAt(null)
    setView('left')
    setNote('已拆开：A 留下，B 回到列表。')
  }
  const remix = () => {
    setMerged(true)
    setView('group')
    setFocus('left')
    setNote('已重新合并：A+B 又是一个打开项。')
  }

  return (
    <div className={s.page}>
      <header className={s.bar}>
        <div className={s.barHead}>
          <h1 className={s.title}>合并 Session item · 可交互样例</h1>
          <span className={s.tag}>?session-merge-interactive-lab</span>
        </div>
        <p className={s.lede}>
          真的点：C / 合并项 / 主区域两半 / ⋯ 菜单 / 拆开合并 / 重新合并。
        </p>
        <p className={s.status}>{note}</p>
        <Button size="sm" variant="outline" onClick={remix} disabled={merged}>重新合并 A+B</Button>
      </header>

      <div className={s.app}>
        <aside className={s.sidebar}>
          <div className={s.groupLabel}>今天</div>
          <SessionRow {...rowProps('c', C, view === 'c', () => { setView('c'); setNote('当前：C（单会话）') })} />
          <SessionRow {...rowProps('other', OTHER, view === 'other', () => { setView('other'); setNote('当前：普通会话') })} />

          {merged ? (
            <div
              className={s.mergeItem}
              data-state={view === 'group' ? 'selected' : undefined}
              data-focus={focus}
              role="treeitem"
              aria-selected={view === 'group'}
              onClick={() => { setView('group'); setNote(`当前：A+B（焦点 ${focus === 'left' ? 'A' : 'B'}）`) }}
              onContextMenu={openMenu}
            >
              <span className={s.glyphSpace} aria-hidden="true" />
              <span className={s.half} data-side="left" onClick={() => { setFocus('left'); setView('group'); setNote('当前：A+B，焦点 A') }}>
                <span className={s.title}>{LEFT}</span>
                <span className={s.focusLine} aria-hidden="true" />
              </span>
              <span className={s.seam} aria-hidden="true" />
              <span className={s.half} data-side="right" onClick={() => { setFocus('right'); setView('group'); setNote('当前：A+B，焦点 B') }}>
                <span className={s.title}>{RIGHT}</span>
                <span className={s.focusLine} aria-hidden="true" />
              </span>
              <div ref={menuTrigger} className={s.action}>
                <IconButton icon={Ellipsis} size="xs" tip={false} label={t('expose.rowMenu')} onClick={openMenu} />
              </div>
            </div>
          ) : (
            <>
              <SessionRow {...rowProps('left', LEFT, view === 'left', () => { setView('left'); setNote('当前：A（拆开后的普通会话）') })} />
              <SessionRow {...rowProps('right', RIGHT, view === 'right', () => { setView('right'); setNote('当前：B（拆开后的普通会话）') })} />
            </>
          )}
          <div className={s.listHint}>{merged ? '当前是一个合并项' : '已拆开：两条普通 session'}</div>
        </aside>

        <main className={s.main} data-mode={view === 'group' ? 'split' : 'single'}>
          {view === 'group' ? (
            <div className={s.split}>
              <button
                type="button"
                className={s.pane}
                data-focus={focus === 'left' || undefined}
                onClick={() => { setFocus('left'); setNote('焦点：A') }}
              >
                <span className={s.paneTitle}>{LEFT}</span>
                <span className={s.paneBody}>这里是左侧会话的内容区域。点它 = 焦点切到 A。</span>
              </button>
              <span className={s.paneSeam} aria-hidden="true" />
              <button
                type="button"
                className={s.pane}
                data-focus={focus === 'right' || undefined}
                onClick={() => { setFocus('right'); setNote('焦点：B') }}
              >
                <span className={s.paneTitle}>{RIGHT}</span>
                <span className={s.paneBody}>这里是右侧会话的内容区域。点它 = 焦点切到 B。</span>
              </button>
            </div>
          ) : (
            <div className={s.single}>
              <span className={s.paneTitle}>
                {view === 'c' ? C : view === 'other' ? OTHER : view === 'left' ? LEFT : RIGHT}
              </span>
              <span className={s.paneBody}>
                {view === 'c' ? '当前是 C。合并项留在 sidebar 里，点它可以回到 A+B。' : '这是普通 session 的单页视图。'}
              </span>
            </div>
          )}
        </main>
      </div>

      {menuAt && (
        <SessionActionsMenu
          sessionId="merge-interactive"
          title={`${LEFT} ⫽ ${RIGHT}`}
          isPinned={false}
          openState="shown"
          x={menuAt.x}
          y={menuAt.y}
          onClose={() => setMenuAt(null)}
          onUnmerge={unmerge}
          actions={{
            togglePin: noop,
            rename: noop,
            archive: noop,
            remove: noop,
            unmerge,
          }}
        />
      )}
    </div>
  )
}
