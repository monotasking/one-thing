import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu'
import { Unlink } from '../../components/icons'
import { useConfirm } from '../../ui/Dialog'
import { useT } from '../../i18n'
import { sessionRefOf } from '../../content/session-ref'
import { focusSessionSeat } from '../../content/session-open'
import { dropRef } from '../../workbench/drop-commit'
import { useExposeStore } from '../store'
import { togglePinAndAnnounce } from './pin-announce'
import { closeSessionAndAnnounce, deleteSessionAndAnnounce, forkSessionAndOpen } from './session-actions'
import type { RegionId } from '../../workbench/regions'

/**
 * **新会话列表那一张表的五个动作**(S4-b 笔 5,样例页的会话行菜单 + 派工单加的「归档」)。给了它,这张菜单
 * 就画新列表那一形;不给,与从前逐字相同。动作本身(调哪份契约、失败了说什么)由列表那一层办,这只组件只管
 * 「哪几行、什么顺序、删之前问一句」:
 *
 *   置顶 / 取消置顶     复用 `expose.pin/unpin`(同一句话)
 *   重命名…             复用 `expose.menuRename`(行内原地改名,与旧表同一形)
 *   换工作目录…         只给编程会话(`changeWorkdir` 在场时)
 *   归档                新列表才有(后端的「收起来」:列表缺省不列它,账本照旧)
 *   ────
 *   删除…               danger;删之前照旧走 `useConfirm`(新后端是软删,可列表上再也回不来,那一问照旧)
 */
export interface SessionMenuActions {
  readonly togglePin: () => void
  readonly rename: () => void
  readonly changeWorkdir?: () => void
  readonly archive: () => void
  readonly threadCount?: number
  readonly remove: () => void | Promise<void>
  /** 合并项才有:取消这一组,两条 session 回到各自独立。 */
  readonly unmerge?: () => void
  readonly automation?: {
    readonly paused: boolean
    readonly runNow: () => void
    readonly togglePause: () => void
    readonly remove: () => void
  }
}

export function SessionActionsMenu({
  sessionId,
  title,
  isPinned,
  openState,
  forkAgentId,
  x,
  y,
  onClose,
  actions,
}: {
  sessionId: string
  title: string
  /** 右键那一刻这条会话置顶没有(快照)。决定第六行念「置顶」还是「取消置顶」。 */
  isPinned: boolean
  /**
   * 右键那一刻它开着没有(快照;判据 `workbench.openStateOf`,与行尾那颗点
   * 同一只纯函数)。`null` = 哪儿都没开 → 「关闭」那一行**整格不在场**。
   */
  openState: 'shown' | 'hidden' | null
  /**
   * 能分叉时那台 agent 的 id(A5-b;快照,判据 `data/acp-sessions-source.forkAgentOf`:ACP 会话 ∧
   * 那台 agent **明确**报了 `sessionCapabilities.fork`)。缺席 =「分叉」那一行**整格不在场** ——
   * 普通会话没有分叉这回事,与「关闭」同一条「没有对象就不在」的判词,不是禁灰。
   */
  forkAgentId?: string
  x: number
  y: number
  onClose: () => void
  /** 新会话列表那一形的动作(见 `SessionMenuActions`);不给 = 旧树那一形,逐字不变。 */
  actions?: SessionMenuActions
}) {
  const t = useT()
  const confirm = useConfirm()
  if (actions) {
    return (
      <Menu x={x} y={y} onClose={onClose} label={t('expose.rowMenu')}>
        {actions.automation && <AutomationItems automation={actions.automation} onClose={onClose} />}
        <MenuItem
          onClick={() => {
            onClose()
            actions.togglePin()
          }}
        >
          {t(isPinned ? 'expose.unpin' : 'expose.pin')}
        </MenuItem>
        <MenuItem
          onClick={() => {
            onClose()
            actions.rename()
          }}
        >
          {t('expose.menuRename')}
        </MenuItem>
        {actions.unmerge && (
          <MenuItem
            icon={Unlink}
            onClick={() => {
              onClose()
              actions.unmerge?.()
            }}
          >
            {t('expose.menuUnmerge')}
          </MenuItem>
        )}
        {actions.changeWorkdir && (
          <MenuItem
            onClick={() => {
              onClose()
              actions.changeWorkdir?.()
            }}
          >
            {t('sessionSidebar.menuChangeWorkdir')}
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            onClose()
            actions.archive()
          }}
        >
          {t('sessionSidebar.menuArchive')}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          danger
          onClick={() => {
            // 先收菜单再开确认框(次序的判词在文件头三张状态表 ① 里,与旧表同一条)。
            onClose()
            void confirm({
              title: t('expose.deleteConfirmTitle'),
              description: actions.threadCount
                ? t('sessionSidebar.deleteWithThreads', { name: title, n: actions.threadCount })
                : t('expose.deleteConfirmBody', { name: title }),
              confirmLabel: t('expose.deleteConfirmAction'),
            }).then((ok) => {
              if (!ok) return
              return actions.remove()
            })
          }}
        >
          {t('expose.menuDelete')}
        </MenuItem>
      </Menu>
    )
  }
  return (
    <Menu x={x} y={y} onClose={onClose} label={t('expose.rowMenu')}>
      <MenuItem
        onClick={() => {
          onClose()
          useExposeStore.getState().enterSession(sessionId)
        }}
      >
        {t('files.menuOpen')}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        onClick={() => {
          onClose()
          openInFocusLeaf(sessionId)
        }}
      >
        {t('expose.menuOpenNewTab')}
      </MenuItem>
      <MenuSeparator />
      {/*
       * Quick Look。**它与 Space 是同一口**(`store.openQuickLook`):行上那只
       * 眼睛退役之后,鼠标这条路与键盘那条路仍然落在同一个动作上。
       * 键沿用 `card.preview` —— 卡片时代那只眼睛的名字就是它,同一句话不新立键。
       */}
      <MenuItem
        onClick={() => {
          onClose()
          useExposeStore.getState().openQuickLook(sessionId)
        }}
      >
        {t('card.preview')}
      </MenuItem>

      {/*
       * ── 第二段:改这条会话本身(A2)──────────────────────────────────────
       * 与第一段的差别是**动手的对象**:上面四行改的是「它摆在哪儿」,这三行改的
       * 是这条会话自己(它开着没有 / 置不置顶 / 叫什么)。所以中间一条分隔线。
       */}
      {openState !== null && (
        /*
         * **关闭 ≠ 删除**(拍板 5 的原话:把这条从所有开着它的格子里摘掉,
         * 不删数据)。动作整件在 `workbench.closeRef`,播报在
         * `session-actions.closeSessionAndAnnounce` —— 这一行连「摘几处」都不知道。
         */
        <MenuItem
          onClick={() => {
            onClose()
            closeSessionAndAnnounce(sessionId)
          }}
        >
          {t('expose.menuClose')}
        </MenuItem>
      )}
      {/*
       * 置顶 / 取消置顶。**与 ⌘⇧P 是同一口**(`togglePinAndAnnounce`)——
       * 一件事两个入口,播报也就只有一个产地(判词在那只文件上)。
       * 念哪一句由快照 `isPinned` 定:它说的是「按下去会发生什么」,
       * 所以置顶着的行念「取消置顶」。
       *
       * **不画 ⌘⇧P 的键帽**:`ui/MenuItem` 今天没有快捷键那一格(它的 API 是
       * children 复合形,键帽得是一格新 props + 一列排版),而全壳没有第二张
       * 菜单画键帽 —— 为一行现开一格库件 API 会让这张表成为孤例。
       * **这处与派工单的出入写在 A2 的交卷报留账里。**
       */}
      <MenuItem
        onClick={() => {
          onClose()
          togglePinAndAnnounce(sessionId)
        }}
      >
        {t(isPinned ? 'expose.unpin' : 'expose.pin')}
      </MenuItem>
      {forkAgentId && (
        /*
         * 分叉(A5-b,方案 §3.7)。新会话建成后直接进去 —— 结果在屏上,失败才说话
         * (判词在 `session-actions.forkSessionAndOpen`)。
         */
        <MenuItem
          onClick={() => {
            onClose()
            void forkSessionAndOpen(sessionId, forkAgentId)
          }}
        >
          {t('expose.menuFork')}
        </MenuItem>
      )}
      {/*
       * 重命名…:这一行**只翻形态**(store 的 `startRename`),真正改名发生在
       * 那一行长出来的输入框里(↵ 落定 / Esc 收回)。所以它不是一次写,
       * 后面那三个点说的正是「还有一步」。
       */}
      <MenuItem
        onClick={() => {
          onClose()
          useExposeStore.getState().startRename(sessionId)
        }}
      >
        {t('expose.menuRename')}
      </MenuItem>

      {/* ── 第三段:删掉它。单独一段 —— 它与上面那些不是同一个量级。 ───────── */}
      <MenuSeparator />
      <MenuItem
        danger
        onClick={() => {
          /*
           * 次序:**先关菜单,再问**(判词在文件头③)。`confirm` 是进程级单槽
           * hub 上的一个动作,引用稳定,菜单卸载之后这条 promise 照样活着。
           */
          onClose()
          void confirm({
            title: t('expose.deleteConfirmTitle'),
            description: t('expose.deleteConfirmBody', { name: title }),
            confirmLabel: t('expose.deleteConfirmAction'),
          }).then((ok) => {
            if (!ok) return
            return deleteSessionAndAnnounce(sessionId)
          })
        }}
      >
        {t('expose.menuDelete')}
      </MenuItem>
    </Menu>
  )
}

/**
 * 「在右侧打开 / 在新标签页打开」= 一次**落在焦点会话叶上**的落定。
 *
 * 走 `dropRef` 而不是自己拼动作:落点的语义(并成两格 / 开成新标签、落完点亮它、
 * 焦点跟过去)整件住在那一只事务动作里,拖拽与菜单读同一份。
 * 焦点叶不在(树还没播种)时什么都不做 —— 那一刻没有「旁边」可言。
 *
 * ── W6-b:两项各自换了落点,**行为一项不变一项变好** ──────────────────────
 * 单叶政策(设计 v3 §2)之后中央区不再切第二片叶,所以从前那两句
 * `{kind:'leaf', zone:'e'|'s'}` 已经没有对象:W6-a 的止血把它们都退成了
 * 「开成一格新标签」。现在:
 *  · **在右侧** → `pair right` —— 「开在右边」在两格模型里的字面意思就是
 *    「与你正在看的那个并排,放右边」(设计 v3 §5 的内容区右带,同一只
 *    `store.pairRefs`,菜单与拖拽共用);
 *  · **在新标签页** → `open` —— 在同一片叶的末尾开一格新标签。
 *
 * ── 09-12:第二项**改的是名字,不是行为**(拍板 4)────────────────────────
 * W6-b 在这里留了一格账:「『在下方』在新模型里名不副实,删不删是用户的拍点,
 * 本批不擅自动它」。用户 09-12 拍了 —— **不删,改名为它真做的事**。
 * 所以这一支的实现一个字没动(仍然是那一句 `dropRef({kind:'open'})`),
 * 动的只有第二个入参的名字(`'below'` → `'newTab'`)与屏幕上那句话:
 * 参数名从前说的是「往哪个方向」,现在说的是「开成什么」—— 竖着并排这件事
 * 不存在(§12「三格及以上并排不做」),所以方向这个维度在会话这边压根没有对象。
 */
function AutomationItems({ automation, onClose }: { automation: NonNullable<SessionMenuActions['automation']>; onClose: () => void }) {
  const t = useT()
  const items = [
    { id: 'run-now', label: t('automation.runNow'), act: automation.runNow },
    { id: 'pause', label: t(automation.paused ? 'automation.resume' : 'automation.pause'), act: automation.togglePause },
    { id: 'remove', label: t('automation.remove'), act: automation.remove },
  ]
  return (
    <>
      {items.map((item) => (
        <MenuItem
          key={item.id}
          testId={`automation-menu-${item.id}`}
          onClick={() => {
            onClose()
            item.act()
          }}
        >
          {item.label}
        </MenuItem>
      ))}
      <MenuSeparator />
    </>
  )
}

function openInFocusLeaf(sessionId: string): void {
  const seat = focusSessionSeat()
  if (!seat) return
  const ref = sessionRefOf(sessionId)
  const region = seat.region as RegionId
  dropRef(ref, { kind: 'open', region, leafId: seat.leafId })
}
