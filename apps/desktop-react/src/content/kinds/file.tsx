import { registerContentKind } from '../../workbench/kinds'
import { baseNameOf, revealMutation } from '../../data/files-source'
import { fileGlyphOf, tabIconOf } from '../../data/file-icons'
import { isDirty, useViewerSource } from '../../data/viewer-source'
import { FileViewer } from '../viewer/FileViewer'
import { FileGlyphMark } from '../FileGlyph'
import { fileTabLabelOf } from '../file-tab-title'
import { askViewerClose } from '../viewer/close-hub'
import type { ContentRef } from '../../workbench/kinds'

/**
 * **文件这一种内容**(设计 §1.1;它就是从前那块「查看器」瓦的降格)。
 *
 * `key` = 绝对路径,`singleton: false` —— 同一份文件可以在两片叶里各开一个
 * (那正是 W3「拖一份到旁边对照着看」要的)。`resident` 缺席:文件当然关得掉。
 *
 * ── 四条自述各自替掉了什么(其中 `toolbar` 已于 W7-c 退役) ──────────────────────────────────────────────
 *  · `title` —— 从前是 `ViewerPanel` 那只 effect 往 `live-title` 里发布的一句话。
 *    静态那一半(文件名)在这里;**未保存丸**那一半仍然是活的,由查看器
 *    发布进 `live-title`(键 = refId),叶檐读表时活的盖静的;
 *  · `toolbar` —— **W7-c 整格退役**。W1 时它是一句自述、由叶檐挂进动作组;
 *    顶栏右端做减法之后(裁定 2:只剩 ⋯ 与 AgentChip)那个槽位没有了,它唯一的
 *    住户(markdown 的「渲染 ⇄ 源码」)搬进内容区自己的右键菜单,由查看器型
 *    自述 `viewModes` 那组**纯数据**;
 *  · `beforeClose` —— 从前是 `FileViewer` 里那格 `confirmClose` state + 它自己
 *    挂的 `ViewerCloseConfirm`。现在关闭这件事发生在**叶檐**上(tab 的 ✕),
 *    所以那一问必须由这一种自己答,不能长在被关掉的那棵树里;
 *  · `dispose` —— 关闭 = 丢实例(隐藏不丢)。设计 §2.3 那张表的数据侧。
 */

/** 文件名的活标题里那个未保存丸,由查看器发布;这里给的是静态那一半。 */
function titleOf(ref: ContentRef) {
  const live = useViewerSource.getState().instances[ref.key]
  const name = live?.file?.name ?? baseNameOf(ref.key)
  return {
    text: name,
    dirty: live ? isDirty(live.file, live.edit) : false,
    // 提示给**整条路径**:tab 上那格窄,而两个目录里的同名文件在屏幕上长得一样。
    // 交的是**路径形**(09-13):檐与 tab 条据此画成「名字一行 + 目录一行」,
    // 而「这是一条路径」这件事由这里说 —— 消费者认不出,也不许猜。
    tip: { path: ref.key },
  }
}

/**
 * tab 上那枚图标。**那个联合在 `data/file-icons` 里拆**(单产地,判据在
 * `file-glyph-single-source.test.ts`),这里只是一行委托。
 */
function iconOf(ref: ContentRef): string {
  return tabIconOf(baseNameOf(ref.key))
}

/**
 * **标签上的名字**(2026-11-25):没有同名文件就是完整文件名;有同名就从公共
 * 目录往下画相对路径,文件名那一段不被省略号吃掉(`tabFull`)。
 */
function tabTitleOf(ref: ContentRef, open: readonly ContentRef[]): string {
  return fileTabLabelOf(
    ref.key,
    open.filter((one) => one.kind === 'file').map((one) => one.key),
  )
}

/** 标签上的图标:与引用 chip 同一枚文件类型字标,不是一只通用 lucide。 */
function tabIconOfFile(ref: ContentRef) {
  return <FileGlyphMark glyph={fileGlyphOf(baseNameOf(ref.key))} size="inline" />
}

registerContentKind(
  {
    id: 'file',
    singleton: false,
    title: titleOf,
    tabTitle: tabTitleOf,
    tabIcon: tabIconOfFile,
    tabFull: true,
    icon: iconOf,
    render: (ref) => (
      <FileViewer
        path={ref.key}
        /*
         * reveal 走 `revealMutation`(7d)。这里与 FilesPanel 逐字同一条:
         * 内容表只把回调透传下去,那颗真钮长在 viewer/HonestState 里。
         */
        onReveal={(path) => void revealMutation.run(path)}
      />
    ),
    beforeClose: (ref) => askViewerClose(ref.key),
    dispose: (ref) => useViewerSource.getState().dispose(ref.key),
    /*
     * **它是伴随面,但不继承**(C3,设计 §3.3 / 拍点 2)。
     *
     * 「是」= 切会话时它跟着收放:用户在甲会话里停在 `Dock.tsx` 第 120 行,切去乙
     * 再切回来,那格查看器还在原位、还在第 120 行(行号与滚动位住在
     * `viewer-source` 的 `instances[path]` / `scrolls[path]`,而收放走的是「摘一格」
     * 不是「关一格」—— 上面那句 `dispose` 只在**关闭**那条路上跑,所以实例一路留着)。
     *
     * 「不继承」= **不自述 `seed`**:那是甲在看的文件,与乙无关。这一格空着是判据
     * 本身,不是漏写 —— 判词在 `ContentCompanion.seed` 上(缺席 = 这一种不继承)。
     */
    companion: {},
  },
  import.meta.hot,
)
