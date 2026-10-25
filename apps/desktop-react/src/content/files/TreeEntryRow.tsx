import { useRef, useState } from 'react'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { ChevronDown, ChevronRight, Ellipsis } from '../../components/icons'
import { ButtonBase } from '../../ui/ButtonBase'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { useInlineEdit } from '../../ui/inline-edit'
import { OpenDot } from '../../ui/OpenDot'
import { IconButton } from '../../ui/IconButton'
import type { TFn } from '../../i18n'
import { glyphOf, isHiddenName } from '../../data/file-icons'
import type { TreeRow } from '../../data/files-source'
import { FileGlyphMark } from '../FileGlyph'
import s from '../FilesPanel.module.css'

/** 树上真正的一行(骨架行 / 注行是另外两形,它们不是条目)。 */
export type EntryRow = Extract<TreeRow, { kind: 'entry' }>

/**
 * 缩进不写字面 px:深度以无单位数进 CSS 变量,一格多宽由样式表说了算。
 *
 * 它住在这里而不是面板里:缩进是**一行**的几何,骨架行与注行照抄的也是
 * 「条目行那一格缩进」——它们同高同缩进正是窗口化算式成立的前提。
 */
export function depthVar(depth: number): CSSProperties {
  return { '--depth': depth } as CSSProperties
}

/**
 * 一行 = 一颗按钮(箭头 / 标识 / 名字)+ 两件挂在行尾的东西。
 *
 * 为什么行尾那两件是按钮的**兄弟**而不是它的孩子:`<button>` 里不许再套
 * `<button>`(HTML 明令,而且读屏软件会把内层那颗念丢)。所以外面裹一层 div
 * 管悬停底色与右键,`data-file-*` 那一族仍然挂在**按钮本身**上 —— 门与单测
 * `querySelector('[data-file-path=…]').click()` 走的还是同一条路,一个字不用改。
 *
 * ── 09-01 裁定:**没有双击**,动作全在右键菜单里 ────────────────────────
 * 报障原话是「file 的双击,间隔多久了,还能出现?」。查下去发现两件事:
 *  · 这台壳对「隔多久还算双击」**一个判据都没有** —— 挂的是 `onDoubleClick`,
 *    而 Blink 自己不计时,它只看平台递进来的 `clickCount` 是不是 2;那个数在
 *    macOS 上由 AppKit 按**系统偏好里的「双击速度」**算,滑杆调慢就没有上限;
 *  · 更要命的是**触控板双指点按到达时就是双击形态**,与右键语义正面打架 ——
 *    用户想开右键菜单,得到的是详情浮层。
 * 用户的裁定不是「把窗口收紧」,是**整条删掉**:打开 = 单击 / ↵,动作 = 右键菜单,
 * 详情不再设双击入口(它的两个入口是 ⌘I 与右键菜单里的那一行)。
 * CLAUDE.md 禁令区「禁双击作为动作触发」就是这条判例。
 *
 * 于是这一行上只剩两种手势:**单击 = 打开 / 展开**,**右键(或行尾 ⋯)= 动作菜单**。
 *
 * ── 单击与 ↵ 的差别只有一件事:**焦点去哪**(09-03 R2,§11 拍点 1 的 (a) 档)──
 * 两者都打开那份文件;单击**焦点留在树上**(浏览器自己把焦点落在这颗按钮上,
 * 这一行一个字都不用做),↵ 额外把焦点送进查看器 —— 「导航器里浏览不抢焦点,
 * 确认才抢」(VS Code / Finder 惯例)。这一行只负责说清楚「这一下是哪种手势」
 * (`onActivate(viaKeyboard)`),**焦点送到哪儿由面板那一层用 `activateScope`
 * 去问树** —— 查看器此刻可能在面板分栏里、也可能在舞台 / 浮窗 / 架子上,
 * 一行文件树不该知道那件事。
 *
 * ── 键盘:⌘I / ⌘↵ **不在这一行上了**(09-03 R2)────────────────────────────
 * 它们仍然是面域局部键(「看这一项的详情」需要一个目标,所以不属于全局那一族),
 * 但落点从这一行自己的 `keydown` 搬到了**面板那一格作用域**的 `keyHandlers`:
 * 声明在 `focus/scopes.ts` 的 `FOCUS_SCOPES.files.keys`,路由由响应链按活动路径
 * 的深度做(设计 §4.3),裁决仍是「局部先接、没接住放行全局」——只是那个「先」
 * 不再靠冒泡序。
 *
 * 这一行于是只剩**报到**:拿到焦点时把自己交给面板(`onCurrent`),失去时销号。
 * 「哪一行」这个问题必须有人答,而答案不许是 `document.activeElement`
 * (设计 §7「谁都不许」的第三条)——这一行本来就是焦点真的落在上面的那一族,
 * 所以由它逐行报,比全局查一次更准也更便宜。
 *
 * ── 三张状态表(状态先行)────────────────────────────────────────────────
 *  ① 生命周期:纯受控件,零 store 订阅、零副作用(只有一颗量矩用的 `wrapRef`)。
 *     `key` 是 `row.path`(面板那一侧给),所以展开 / 收起 / 开文件都不重挂它 ——
 *     「树不卸载」那三条断言钉的正是这件事。
 *  ② UI 生命状态:无。一行**永远有内容**(它是从已经读回来的目录项摊出来的);
 *     「还没有内容」的三档(骨架 / 空 / 失败)是另外两形的行,不在这件里。
 *  ③ UI 交互状态:
 *     rest      —— 底透明;⋯ `opacity: 0`(不占位地藏着,悬停才露面)
 *     hover     —— `.rowWrap:hover` 换底;⋯ 露面
 *     focus     —— 全局 `:focus-visible` 环(行按钮 / ⋯ 各自一圈,不自绘)
 *     selected  —— `.rowSel` 底色(此刻手指头点在哪一行)
 *     openState —— 行尾一颗点,**两态**(实心 = 显示中 / 空心 = 已隐藏,W1);
 *                  与选中是两件事(可以选中 A 而开着 B)。空心那一颗可点(请回来),
 *                  实心那一颗是纯装饰
 *     hidden    —— `.rowHidden` 整行淡显(判据在 `data/file-icons` 的 isHiddenName)
 *     disabled  —— 无。一行永远可点。
 *     renaming  —— 名字那一格原地换成一只输入框(S4-d,只有会改名的那一套后端才走得到,见下面 `renaming`)。
 *                  箭头槽与标识槽不动,行高不变(窗口化算式的前提);那一拍这一行不是按钮(`<button>` 里
 *                  不许放输入框),点 / 拖 / 右键都截在输入框上,免得点一下输入框就把这一行打开了。
 */
export function TreeEntryRow({
  row,
  t,
  selected,
  openState,
  onActivate,
  onCurrent,
  onMenu,
  onRestore,
  onDragPointerDown,
  renaming,
}: {
  row: EntryRow
  t: TFn
  selected: boolean
  /**
   * **三态**(W1,设计 §2.3):`'shown'` = 打开着并显示,`'hidden'` = 打开着但
   * 隐藏,`null` = 没开。判据整件是纯函数 `workbench/store` 的 `openStateOf`,
   * 这一行只画。
   *
   * T0 拍点甲把「树行带标记」细化成两态:撤掉 Viewer 瓦之后,**回访一个打开着
   * 的文件的入口就是这一列点** —— 点空心那一颗 = 请回来(回它藏起来时那个位置)。
   */
  openState: 'shown' | 'hidden' | null
  /**
   * 打开 / 展开这一项。`viaKeyboard` = 这一下是**↵ 按出来的**,不是鼠标点的 ——
   * 「导航器里浏览不抢焦点,确认才抢」(§3.5 规则 4 / §11 拍点 1 的 (a) 档)
   * 全靠这一格分开两种手势,判据在按下去的那一刻就有,不必事后猜。
   */
  onActivate: (viaKeyboard: boolean) => void
  /**
   * 焦点进 / 出这一行。`el` 是这一行的**外框**(浮层贴的是它的矩,与右键那一路
   * 同一处锚点算式);交出 null = 焦点离开了这一行。
   */
  onCurrent: (row: EntryRow, el: HTMLElement | null) => void
  /**
   * 开这一行的动作菜单。交出去的是**这一行外框的矩形 getter**(活的,跟滚),
   * ⋯ 与右键交的是**同一个** —— 菜单开在面板旁边、与这一行顶对齐,
   * 落点算式在 `content/file-floats` 的 `anchorBeside`(09-24)。
   */
  onMenu: (rowRect: () => DOMRect | null) => void
  /** 点空心那颗点 = 把这一份请回它藏起来时那个位置。没开 / 显示中时用不着。 */
  onRestore?: () => void
  /**
   * **按住这一行 = 拖它**(W3,设计 §3.1 第一行:文件树一行 → `file:<path>`,
   * 目录 → `dir:<path>`)。
   *
   * 这一行自己**不认识拖拽**:它只把「按下了」连同事件递出去,拖成什么、能落到
   * 哪儿由面板那一层说了算(`content/FilesPanel` 的 `useContentDrag`)——与
   * 「焦点送到哪儿由面板那一层用 `activateScope` 去问树」是同一条分工。
   *
   * 递给的是**行的外框**(不是那颗按钮):行尾那颗 ⋯ 与打开点也在框里,而按在
   * 它们身上时不该起拖 —— 那两件各自 `stopPropagation`(⋯ 是 `ui/IconButton`
   * 的 onClick,打开点自己已经 stop 了),而 `pointerdown` 从它们身上冒上来时
   * 起拖阈值会把「按一下就松」滤掉,所以点它们仍旧是点它们。
   *
   * **行不离开树**(树 / 面常驻铁律的拖拽版,设计 §3.1 末句):这一格只递事件,
   * 一个字都不改这一行的存在与位置。
   */
  onDragPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
  /**
   * 这一行此刻在改名(面板那一层记着是哪一行;不给 = 没在改)。↵ 落定交回草稿,Esc 收回;失焦什么都不做
   * (手势归 `ui/inline-edit`,与会话行改名同一形 —— 判词在 `expose/components/SessionRename.tsx`)。
   */
  renaming?: { onCommit: (draft: string) => void; onCancel: () => void }
}) {
  const Caret = row.expanded ? ChevronDown : ChevronRight
  const glyph = glyphOf(row.name, row.type, row.expanded)
  const hidden = isHiddenName(row.name)
  const wrapRef = useRef<HTMLDivElement>(null)

  /*
   * 这一行交出去的是**来源**(一个量自己外框的 getter),不是算好的坐标 ——
   * **锚点算式只有一处产地**(`content/file-floats`;09-02 批 9d 的真机对照量出过
   * 「行上先算一遍、那边再算一遍」多出来的那条缝)。
   *
   * **⋯ 与右键交的是同一个**(09-24 报障「不要挡着文件 list,我说了没?」):
   * 右键从前交出的是指针事件、菜单开在光标处 —— 那一下点在列表上,菜单就压在列表上。
   * 现在两条路都说「是这一行」,菜单开在面板旁边、与这一行顶对齐。
   * 它是 getter 而不是一次快照:列表滚动时浮层跟着这一行走(ui/float 的 rect 档);
   * 这一行被窗口化卸载后它答 null,浮层原地不动。
   */
  const rowRect = (): DOMRect | null => wrapRef.current?.getBoundingClientRect() ?? null
  const cls = [s.rowWrap, selected && s.rowSel, hidden && s.rowHidden].filter(Boolean).join(' ')

  return (
    <div
      ref={wrapRef}
      className={cls}
      style={depthVar(row.depth)}
      onContextMenu={(e: ReactMouseEvent) => {
        e.preventDefault()
        // 交的是这一行,不是光标那一点(与行尾 ⋯ 同一个落点,理由见上面 rowRect)。
        onMenu(rowRect)
      }}
      /*
       * 焦点进 / 出**这一行**(含行尾那颗 ⋯:它也在这一行里,⌘I 该作用在同一行)。
       * React 的 onFocus / onBlur 底下是 focusin / focusout,会冒泡 —— 所以挂在
       * 外框上一处就够,不必每颗控件各挂一遍。
       */
      onFocus={() => onCurrent(row, wrapRef.current)}
      onBlur={() => onCurrent(row, null)}
      onPointerDown={onDragPointerDown}
    >
      {renaming ? (
        <div className={s.row} data-file-renaming={row.path}>
          {row.type === 'directory' ? (
            <Caret className={s.caret} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <span className={s.caret} aria-hidden="true" />
          )}
          <FileGlyphMark glyph={glyph} className={s.glyph} />
          <EntryRenameField name={row.name} label={t('files.renameLabel')} {...renaming} />
        </div>
      ) : (
      /*
       * 一行是**结构件**(视觉本该定制:缩进、标识槽、名字),所以它消费
       * `ui/ButtonBase`(只清 UA)而不是 `ui/Button` —— 套一颗 ghost 钮上来,
       * 27 高的紧凑树当场变成一列按钮。
       */
      <ButtonBase
        className={s.row}
        aria-expanded={row.type === 'directory' ? row.expanded : undefined}
        /* 门用的稳定选择器(与 EdgeShelf 的 data-shelf / data-panel 同一条判例):
         * 文案会跟着语言变,路径不会。标识也留两格 —— 「这一行画的是哪一枚」
         * 是可断言的事实,而 SVG 里的 path 数据不是。 */
        data-file-path={row.path}
        data-file-type={row.type}
        data-file-depth={row.depth}
        data-file-form={glyph.kind}
        data-file-icon={glyph.kind === 'icon' ? glyph.icon : undefined}
        data-file-tone={glyph.kind === 'icon' ? glyph.tone : undefined}
        data-file-brand={glyph.kind === 'brand' ? glyph.brand : undefined}
        data-file-hidden={hidden ? 'true' : undefined}
        data-file-open={openState ?? undefined}
        data-file-selected={selected ? 'true' : undefined}
        onClick={() => onActivate(false)}
        /*
         * ── ↵:开文件**并且**把焦点送进查看器(§11 拍点 1)────────────────
         * 一颗 `<button>` 上的 ↵ 本来就会合成一次 click,所以这里必须
         * `preventDefault()` 把那一次挡掉 —— 不挡就开两遍(目录那一行更明显:
         * 展开又收起,等于按了个寂寞)。挡掉之后由这一句自己叫,并且告诉面板
         * 「这是键盘那条路」。
         *
         * **带修饰键的 ↵ 不算**:⌘↵ 是面域局部键(详情),归那唯一的派发器;
         * 它已经 `preventDefault` 过了,这里再接一次就会**同时**开详情和开文件。
         */
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
          e.preventDefault()
          onActivate(true)
        }}
      >
        {row.type === 'directory' ? (
          <Caret className={s.caret} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          // 文件没有箭头,但**位子留着** —— 不留,同一层的文件名就会比目录名靠左一截。
          <span className={s.caret} aria-hidden="true" />
        )}
        <FileGlyphMark glyph={glyph} className={s.glyph} />
        <span className={s.rowName}>{row.name}</span>
      </ButtonBase>
      )}
      {/*
       * 「这个文件正开着」。它与选中态是两件事,所以是两处画法(圆点 vs 底色)。
       * **不迁 `ui/StatusDot`**(9b 记的判,9d 复核后维持):那件画的是三档
       * 语义状态色(ok / warn / danger),而这一颗画的是 `--accent`,说的是
       * 「正开着」——它是一处**指认**,不是一格状态。
       *
       * ── W1:两态(设计 §2.3);W5-b:整件入库 ──────────────────────────
       * 实心 = 显示中,空心 = 打开着但隐藏。W1 时这两档就地写在这块面的样式表里
       * (那时只有这一个消费者);W5-b 会话行要画**同一句话**的同一颗点,于是
       * 整件搬进 `ui/OpenDot`(样式逐字搬,一个像素没改)。这里只剩它的**位置**。
       *
       * `openState === null` 时**整格不在场** —— 那一格 `margin-left` 是位置,
       * 没有点就不该占位。
       */}
      {openState !== null && (
        <span className={s.openDot}>
          <OpenDot
            state={openState}
            label={t('files.openStateHidden')}
            testId="files-open-dot"
            onRestore={onRestore}
          />
        </span>
      )}
      {/*
       * 行尾的 ⋯。**消费 ui/IconButton**(09-01 立法:图标钮必须用库件)——
       * 从前它是一颗自绘的 `.more`,hover 配方与别处各写各的,正是那条法的判例。
       * `tip` 关掉:菜单本身就叫「更多操作」,悬停再弹一句同样的话是噪音,
       * 而且它盖在紧挨着的下一行上。
       */}
      <IconButton
        icon={Ellipsis}
        size="xs"
        label={t('files.rowMenu')}
        tip={false}
        className={s.more}
        /* 稳定取件口。从前是 `data-file-more={path}`(自绘钮上的一个自定义属性);
         * 换库件之后走库件那一格 `testId`,值仍然带着路径 —— 门与单测要的是
         * 「按这一行取它的 ⋯」,那一格叫什么名字不是它们关心的事。 */
        testId={`files-more:${row.path}`}
        onClick={() => onMenu(rowRect)}
      />
    </div>
  )
}

/**
 * 改名那一格:初值是这一行的名字,草稿住在这只组件里(它随「这一行在改名」一起生死)。
 * 点 / 按住 / 右键三格截在这里 —— 外框上挂着「打开这一行」「拖这一行」「弹动作菜单」。
 */
function EntryRenameField({
  name,
  label,
  onCommit,
  onCancel,
}: {
  name: string
  label: string
  onCommit: (draft: string) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(name)
  const stop = (e: ReactMouseEvent | ReactPointerEvent) => e.stopPropagation()
  return (
    <Field
      label={label}
      labelHidden
      layout="inline"
      size="sm"
      className={s.renameField}
      onClick={stop}
      onPointerDown={stop}
      onContextMenu={stop}
    >
      <EntryRenameInput value={draft} onChange={setDraft} onCommit={() => onCommit(draft)} onCancel={onCancel} placeholder={label} />
    </Field>
  )
}

/** 输入框那一件(hook 要在 `<Field>` 的 context 之内调,理由与 `SessionRename` 那一件逐字相同)。 */
function EntryRenameInput({
  value,
  onChange,
  onCommit,
  onCancel,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  onCommit: () => void
  onCancel: () => void
  placeholder: string
}) {
  const field = useFieldControlProps()
  const edit = useInlineEdit({ controlId: field.id, onCommit, onCancel })
  return (
    <Input
      {...field}
      {...edit}
      size="sm"
      className={s.renameInput}
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
      data-testid="files-rename-input"
      /* 面板落点的取件口(`FilesPanel.restingTarget` 的第一档),与 `data-expose-rename` 同一手。 */
      data-files-rename=""
    />
  )
}
