import { ReferenceCodeChip } from '../../../references/ReferenceCodeChip'
import { ReferenceTagChip } from '../../../references/ReferenceTagChip'
import type { InlineNode } from '../../model/inline'
import { InlineImage } from './InlineImage'
import { InlineLink } from './InlineLink'
import { InlineMath } from './InlineMath'
import { StreamingWords, useStreamingReveal } from './StreamingReveal'
import s from './InlineRun.module.css'

/**
 * **行内树 → React**,全仓一份。
 *
 * 段落、标题、列表项、表格单元格、引用……凡是装着 `InlineNode[]` 的地方都用它。
 * 各画各的会让「行内码长什么样」有五种答案 —— 这正是块壳把公共件收在一处的同一条
 * 道理,只是这次收的是行内那一层。
 *
 * ── 链接:交给了 `InlineLink`(2026-11-24 起)──────────────────────────
 * 从前这一支只是「看得出是链接、悬停显示地址、点不动」的一段字:P1 时壳里还没有
 * 开外链的宿主口,而画成 `<a href>` 会把整个应用导航走。今天宿主口有了
 * (`platform/open-external`),于是点击与右键两种开法都收进 `InlineLink` ——
 * 它只在这一支里存在,这只文件照旧是一句无状态分派。
 */
export function InlineRun({ nodes }: { nodes: readonly InlineNode[] }) {
  /*
   * 流式期才把文字节点包成词 span(逐词淡入);落定之后走下面那一支原样的字符串。
   * 判据住在 `StreamingReveal` 的 context 里,由段(`rich-text`)在流式期打开 ——
   * 于是历史消息、查看器、工具卡里的行内树一个节点都不多包。
   */
  const reveal = useStreamingReveal()
  return <>{nodes.map((node, index) => renderInline(node, index, reveal))}</>
}

function renderInline(node: InlineNode, index: number, reveal: boolean) {
  switch (node.type) {
    case 'text':
      // 不淡入时直接吐字符串,不套 span —— 多一层元素会让 `pre-wrap` 的空白折叠规则
      // 在边界上出现意外(相邻元素间的换行),而这一段的排版是逐像素定过的。
      return reveal ? <StreamingWords key={index} text={node.text} /> : node.text
    case 'code':
      /*
       * 一格行内码。**整格恰是一枚引用**时画成 chip,否则原样是一格码 ——
       * 两形都由 `ReferenceCodeChip` 出,这一支因此照旧**没有任何一种引用的
       * 名字**(判词与「整格不挖字」的理由在它文件头 / `references/kinds/path-ref.ts`)。
       * 围栏里的路径不走这条路:那是块级 code,是代码不是提及。
       */
      return <ReferenceCodeChip key={index} text={node.text} className={s.code} />
    case 'emphasis':
      return node.strong ? (
        <strong key={index}>
          <InlineRun nodes={node.children} />
        </strong>
      ) : (
        <em key={index}>
          <InlineRun nodes={node.children} />
        </em>
      )
    case 'strike':
      return (
        <s key={index}>
          <InlineRun nodes={node.children} />
        </s>
      )
    case 'link':
      /*
       * 目标地址、点击、右键菜单三件都归 `InlineLink`;这里只把这格行内树递过去。
       * 地址是数据不是文案,所以它不经 i18n:字典里没有一条「某个链接的 href」。
       */
      return (
        <InlineLink key={index} href={node.href}>
          <InlineRun nodes={node.children} />
        </InlineLink>
      )
    case 'image':
      // 夹在字里的图:取得到字节就画图,取不到退回一颗芯片 —— 判词整段在 InlineImage.tsx。
      return <InlineImage key={index} node={node} />
    case 'math':
      // 三态(排好了 / 库没到 / 排不出来)整段在 InlineMath.tsx。
      return <InlineMath key={index} node={node} />
    case 'citation':
      // 角标的呈现(预览卡、来源清单联动)是 P4 的事;在那之前只画一个数字,
      // 而不是把它悄悄丢掉 —— 正文里确实有这一处引用,这是事实。
      return (
        <sup key={index} className={s.citation}>
          {node.index}
        </sup>
      )
    case 'ref':
      /*
       * 一枚引用标签(B2)。**这一支里没有任何一种引用的名字** —— 认得它的是
       * `src/references/` 那张表,这里只把标签递过去。认不出的那一条由
       * `ReferenceTagChip` 画成一枚中性不可点 chip(永不吞字),判词在它文件头。
       */
      return <ReferenceTagChip key={index} tag={node.tag} />
  }
}
