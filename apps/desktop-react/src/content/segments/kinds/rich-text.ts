import { createElement, useEffect } from 'react'
import { blockKey } from '../../assemble/key'
import { forgetMarkdownFrame, markdownToFrame } from '../../assemble/markdown'
import { BlockView } from '../../blocks/BlockView'
import { StreamingReveal } from '../../blocks/inline/StreamingReveal'
import { currentMotionTier } from '../../../components/motion'
import { usePacedText } from '../../text/use-paced-text'
import {
  registerSegment,
  type NodeOf,
  type ProduceCtx,
  type SegmentOf,
  type SegmentViewProps,
} from '../registry'

/**
 * 正文段 —— 消费 `text` 节点,markdown 解析的产物(一串块)。
 *
 * `blockKey` 从 `assemble/key.ts` 直接拿,**不走 `assemble/index.ts`**:那个文件 import
 * 本目录的 barrel,反过来 import 它就是一个环。
 */

/**
 * ── 流式期为什么不在这里解析 ──────────────────────────────────────────────
 * 屏幕上的正文是**全文的前缀**,而那个前缀由 `content/text/pace-buffer.ts` 每
 * 50ms 往前推一格 —— 它是渲染层的时间事实(`live` 的 `produce` 拿不到)。所以
 * 流式期段里只放原文,解析搬进 `RichTextView`:订阅缓冲 → 前缀 → `markdownToFrame`
 * → 块。落定之后 `live` 变假,这里照旧一次全量解析,两条路给出的身份号逐字相同。
 *
 * 非流式的消息(历史、查看器、工具产出的正文)走同一只 View 的另一支,行为与
 * 从前逐字相同。
 */
function produce(node: NodeOf<'text'>, ctx: ProduceCtx): SegmentOf<'rich-text'> | null {
  if (!ctx.live) {
    const { blocks, offsets, ids } = markdownToFrame(ctx.id, node.text, false)
    /*
     * **一个块都没解出来 = 这一节点不成段**(回 null,装配循环不推)。判据留在产地而不是
     * 挪给循环:「空正文算不算一段」是正文这一型自己的事实,循环里写一个 `blocks.length`
     * 就是骨架又认识了一型。它也是 `prose` 那一问的另一半 —— 两处读的是同一格。
     */
    if (blocks.length === 0) return null
    return { kind: 'rich-text', blocks, offsets, ids }
  }

  // 空的活正文不成段 —— 与上面同一条判据(空文本解析出来也是零块)。
  if (node.text === '') return null
  // 缓存身份带上段序号 —— 一条消息会有不止一段正文(锚点归位之后这是常态)。
  return { kind: 'rich-text', blocks: [], offsets: [], live: true, text: node.text }
}

/**
 * 适配:一串 `BlockView`,**不加包裹层**(Fragment 与 context provider 都不产 DOM)——
 * 段是消息那个 flex 列的直接子项,中间插一层 div 会当场改掉 gap 的归属。
 *
 * ── 三件事在这里汇合 ────────────────────────────────────────────────────
 *  ① 节奏缓冲:流式期文本是缓冲器发布的前缀(`usePacedText`);
 *  ② 增量解析:前缀进 `markdownToFrame`(块流 / 稳定前缀 / 16ms 节拍原样不变);
 *  ③ 逐词淡入:`StreamingReveal` 把「按词包 span」的开关交给行内树,落定即关。
 *
 * 落定那一刻 `model` 从「原文」换成「解析好的块」,但 View 还是同一个组件、块 key
 * 还是同一套产地派生 —— React 只打补丁,不重挂。
 */
function RichTextView({ model, segmentKey, ctx }: SegmentViewProps<SegmentOf<'rich-text'>>) {
  const live = model.live === true && model.text !== undefined
  /*
   * 动效档「无」= 不做这两件事:缓冲器不起(直接给全文),词也不淡入(时长归 0,
   * 但连 span 都不必包)。读 `documentElement` 的属性与 `motion.ts` 的 `currentMotionTier`
   * 同一条判据 —— 用户选过的那一档已经把系统 `prefers-reduced-motion` 算进去了。
   */
  const animate = live && currentMotionTier() !== 'none'
  const paced = usePacedText(model.text ?? '', animate)

  /*
   * 流式期这条车道用段 key 做缓存身份(装配那一侧用的是 `messageId#序号`),
   * 两条车道各管各的、互不冲掉对方的帧。落定之后这条车道没人再读 —— 在这里
   * 把它整条丢掉,不然它会跟着模块级单例活到下一次 HMR。
   */
  useEffect(() => {
    if (!live) return
    return () => forgetMarkdownFrame(segmentKey)
  }, [live, segmentKey])

  const frame = live
    ? markdownToFrame(segmentKey, paced, true)
    : { blocks: model.blocks, offsets: model.offsets, ids: model.ids }

  return createElement(
    StreamingReveal,
    {
      active: animate,
      children: frame.blocks.map((block, index) =>
        createElement(BlockView, {
          // key 由**源偏移**派生(§6):流式重解析时同一块的起点不变,React 打补丁
          // 而不是重挂 —— 中段插进来一个新块不会让它后面每一块都重建。
          key: blockKey(segmentKey, index, block, frame.offsets[index], frame.ids?.[index]),
          block,
          ctx,
        }),
      ),
    },
  )
}

/*
 * 几何:`grow` —— 流式期间随字长高;`never` —— 正文没有收起态,落定后不许变矮。
 * `prose`:解出了块(落定)或还有字(流式)就是正文。产地已保证空段才会出厂,这里
 * 仍照表写全,不靠产地的隐含前提。
 */
registerSegment({
  kind: 'rich-text',
  node: 'text',
  produce,
  View: RichTextView,
  geometry: { liveForm: 'grow', settle: 'same-height', shrink: 'never' },
  prose: (model) =>
    model.live === true ? (model.text?.length ?? 0) > 0 : model.blocks.length > 0,
}, import.meta.hot)
