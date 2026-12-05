/**
 * **唯一的注册 barrel**(§3.1 纪律 3)。
 *
 * 每个 kind 的 `index.ts` 在被 import 时把自己注册进表里,这个文件负责逐个 import
 * 它们。所以「加一个块」的代价是:新建一个目录 + 在这里加一行 —— 注册表、壳、
 * ChatStream、别的块,一个都不动。这就是扩展三问里那句「答案不含改别的东西」的
 * 兑现处。
 *
 * 为什么是 barrel 而不是各自在用到的地方 import:注册是**副作用**,副作用散在
 * 各处就没人说得清「这台上到底注册了哪些块」。一个文件,一眼看全。
 *
 * P3 补齐了最后两件:`figure`(它自带**第二张表** —— 图种注册表,mermaid 是今天
 * 唯一的一行)与 `diff`(两个产地同批接:markdown 的 ```diff 围栏和 edit/write
 * 工具的 detail,同一个块、同一个组件)。这台上于是没有「模型有、渲染器没有」的
 * 块了;source-fallback 从此只接**真的**未知(版本错位、将来的新语法)。
 *
 * 2026-09-13 多一行 `image`:独占一段的图(正本 `docs/markdown-image-2026-09.md`)。
 * 它排在 figure 之后 —— 两张图卡是邻居,读表的人一眼看见它们是一族。
 *
 * 2026-09-20 多一行 `math`:块公式(`$$…$$` / `\[…\]`)。它挨着两张图卡,因为它们
 * 都是「重库懒加载 + 库没到时源码可见」的一族;但它自己是 **flow** 不是 object ——
 * 一条公式是纸上的一句话,不是一件被引用的东西(判词在 kinds/math/index.ts)。
 *
 * 2026-11-26 多一行 `properties`:文档开头的 YAML frontmatter。它挨着 `divider`,
 * 因为两者都是「纸面上的一道结构记号」;但属性表是**有内容**的那一种,只是没有
 * 物件的形(判定在 kinds/properties/index.ts)。
 */
import './kinds/paragraph'
import './kinds/heading'
import './kinds/list'
import './kinds/quote'
import './kinds/divider'
import './kinds/properties'
import './kinds/code'
import './kinds/table'
import './kinds/figure'
import './kinds/image'
import './kinds/math'
import './kinds/diff'
import './kinds/terminal'
import './kinds/sources'
import './kinds/source-fallback'
