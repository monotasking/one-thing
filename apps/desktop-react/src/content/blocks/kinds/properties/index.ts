import { registerBlock } from '../../registry'
import { Properties } from './Properties'

/**
 * 注册:frontmatter 属性表是 **flow** —— 文档开头的一段读数,不进壳的物件框。
 *
 * ── 五问逐条 ──────────────────────────────────────────────────────────
 *  · `midway: 'hold'`:没闭合的 frontmatter 不归它管(解析侧根本不产出这一块),
 *    在那一帧里文档头仍按 CommonMark 的样子由分隔线 / 段落代画。
 *  · `settled: 'same'`:收尾行一到,同一块从头到尾不再换型。
 *  · `failure: 'source'`:YAML 坏了 / 顶层不是映射时,解析侧直接交
 *    `source-fallback`(reason `md:yaml`),原文可见。
 *  · `identity: 'origin'`:frontmatter 永远从源文本第 0 个字符开始,身份稳定。
 *  · `geometry: 'flow'`:纸上的一段字,不长出骨架。
 */
registerBlock({
  kind: 'properties',
  presentation: 'flow',
  stream: { midway: 'hold', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Properties,
}, import.meta.hot)
