import { registerReferenceKind } from '../registry'
import { linkActions, linkGlyphOf, openLink } from '../../content/link-open'
import s from '../ReferenceChip.module.css'
import type { ReferenceKind } from '../kind'

/**
 * **出处引用** `<ref type="reference" href="…" title="…"/>`(B2,正本 §1)。
 *
 * 「一处出处」:网页、文档、规范条目 —— 助手说「这句话是从这儿来的」时写的那一枚。
 * **它不是文件**(文件有 `file` 那一种),也不是「打开着的那一格网页」
 * (那是 `kinds/page.ts` 的 `{{page:<tabId>}}`,一件发送时才物化的附件)。
 * 三者共用不了一种自述,因为它们的 Ref、落点、打开法各不相同。
 *
 * ── 三格,缺的三格各有理由 ────────────────────────────────────────────────
 *  · **没有 `source`** —— 它不从抽屉进:人手里没有一张「出处」的候选表。
 *  · **没有 `draft`** —— 壳里没有任何一处**落**一枚出处引用,它只从助手那边来。
 *  · **没有 `parse`** —— 正文里没有第二种写法。裸 URL 与 markdown 链接各有各的
 *    归宿(`InlineRun` 的 `link` 那一支),把它们也认成这一种等于发明新语法,
 *    而正本 §2.4 那条判词是「引用是**已经在正文里的写法**,壳只是认出来」。
 *
 * ── 打开:内置浏览器 ▷ 交给系统(2026-11-24 起右键还多一张动作表)─────────
 * 左键那一下的判词在 `content/link-open` 的 `openLink` 上:「两条路怎么走」与
 * markdown 行内链接是同一句话,所以几个宿主读同一份实现。这里多出来的一格是
 * **右键动作表**:`actions` 把同一对开法交给 `ReferenceChip` 画成菜单 ——
 * 「在内置浏览器打开 / 在默认浏览器打开」由这一种自述,chip 本身不认得链接。
 *
 * `content/browser-launcher` 的那句 `setBrowserTabAdopter(...)` 因此仍只在点下去
 * 那一刻发生:`content/link-open` 只在函数里动态 import 它,本文件静态 import
 * 那只模块不会把登记提前。判词与病历在 `content/link-open.ts` 文件头。
 */


export interface LinkRef {
  kind: 'linkRef'
  href: string
  title?: string
}

/**
 * 屏幕上那几个字:`title` ▷ `label` ▷ **去掉协议的地址**。
 *
 * 最后那一档去协议是因为一行里认得出 `example.com/spec` 的人认不出多出来的
 * `https://` —— 它是语法不是内容。空串在这里不可能出现:`toRef` 已经挡掉了没有
 * `href` 的那一枚。
 */
function linkLabel(ref: LinkRef): string {
  if (ref.title) return ref.title
  return ref.href.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '') || ref.href
}

export const linkReferenceKind: ReferenceKind<never, LinkRef> = {
  id: 'reference',

  tag: {
    type: 'reference',
    toRef: (tag) => {
      const href = tag.attrs.href?.trim()
      // 没有地址就不是一处出处 —— 认不出,照实画中性 chip、原话留屏。
      if (!href) return null
      // `label` 是**通用**属性(编解码器的宽容形把标签文字收在这一格),
      // `title` 是这一种自己的。两格都可能有,`title` 更具体所以在前。
      const title = (tag.attrs.title || tag.attrs.label || '').trim()
      return { kind: 'linkRef' as const, href, ...(title ? { title } : {}) }
    },
    toTag: (ref) => {
      const attrs: Record<string, string> = { href: ref.href }
      if (ref.title) attrs.title = ref.title
      return { type: 'reference', attrs }
    },
  },

  render: (ref) => ({
    className: s.ref,
    dataKind: 'linkRef',
    glyph: linkGlyphOf(ref.href),
    iconClassName: s.refIcon,
    label: linkLabel(ref),
    labelClassName: s.refName,
    /*
     * 提示说的是**整条地址**(标签上那几个字往往是标题,读不出它指向哪儿)。
     * 走 `tooltipText` 而不是字典:一条 URL 是**数据**不是文案,它没有中英两说
     * (与 `kinds/page.ts` 逐字同一条)。
     */
    tooltipText: ref.href,
    clickable: true,
    failKey: 'chat.ref.openLinkFailed',
    failSource: 'chat.linkRef',
  }),

  /**
   * 左键:http(s) 先进内置浏览器,其余 scheme 直接交给系统(判词在
   * `content/link-open` 的 `openLink`)。
   */
  open: (ref) => openLink(ref.href),

  /**
   * 右键那张动作表:**两条路都摆出来**(http(s) 才有内置浏览器那一行)。
   *
   * 表由 `content/link-open` 的 `linkActions` 给,与行内链接同一份 —— 这一格
   * 只把它翻成 chip 认得的形状,不自己决定「有哪几条路」。
   */
  actions: (ref) =>
    linkActions(ref.href).map((action) => ({
      labelKey: action.labelKey,
      icon: action.icon,
      ...(action.iconTone ? { iconTone: action.iconTone } : {}),
      ...(action.feedback ? { feedback: action.feedback } : {}),
      run: () => action.open(),
    })),
}

registerReferenceKind(linkReferenceKind, import.meta.hot)
