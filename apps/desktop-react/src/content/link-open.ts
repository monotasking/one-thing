import { openExternal } from '../platform/open-external'
import { joinPosix } from '../references/kinds/path-ref'
import { resolveIcon } from '../components/icons'
import { DIRECTORY_GLYPH, LINK_MAIL_GLYPH, LINK_UNKNOWN_GLYPH, LINK_WEB_GLYPH, extensionOf, glyphOf } from '../data/file-icons'
import type { FileGlyph } from '../data/file-icons'
import { copyText } from '../services/clipboard'
import { announce } from '../ui/a11y/live-region'
import { t } from '../i18n'
import type { LucideIcon } from 'lucide-react'
import type { MessageKey } from '../i18n'

/**
 * **一条链接的三种动作**(2026-11-24):在内置浏览器打开、在默认浏览器打开、复制链接。
 * 前两种是「开法」,第三种不属于打开 —— 但它与它们同住一张菜单,判词也同住这里。
 *
 * ── 为什么单独立一只文件 ──────────────────────────────────────────────────
 * 同一条链接今天有三个宿主会画出来:助手正文里的出处引用(`references/kinds/link.ts`
 * 的 `reference`)、markdown 行内链接(`blocks/inline/InlineLink`)与检索来源
 * (`research/open-source`)。三者要的「哪条路先走、走不通退到哪」是**同一句话**,
 * 三份实现迟早分叉。所以判词住在这里,三个宿主都读它;`references/kinds/link.ts`
 * 只剩「这一种引用把它写成哪几行动作」。
 *
 * ── 内置浏览器那条路必须**动态 import** ──────────────────────────────────
 * `content/browser-launcher` 在模块作用域里跑一句 `setBrowserTabAdopter(...)`。
 * 静态 import 会把那句登记装进每一个 import 过这只文件的世界(全部渲染聊天的
 * 用例),判词与病历在 `references/kinds/link.ts` 的文件头上,一个字没改。
 *
 * ── 答案的形状 ────────────────────────────────────────────────────────────
 * 每一个动作都答 `Promise<boolean>`:做成了没有。调用方(引用 chip / 行内链接)
 * 据此说一句人话 —— 失败不能静默(异步反馈纪律)。复制那一行的反馈是**就地**的
 * (`feedback` 那一格),菜单不关。
 */

/**
 * 一种开法。`id` 是身份(测试与 key 用),不是屏幕上那几个字。
 *
 * `feedback` 是**复制那一类**就地反馈的判据:有它 = 按下这一行菜单不关,
 * 那一行自己换成「已复制 / 没能复制」,过 `COPY_FEEDBACK_MS` 再换回来
 * (08-31 拍板:复制走就地反馈,零 Toast)。开浏览器那两行没有它 —— 点完就关。
 */
export interface LinkAction {
  id: 'embedded' | 'default' | 'copy'
  labelKey: MessageKey
  icon: LucideIcon
  /** 图标托底那一格用强调色(复制那一行)。 */
  iconTone?: 'accent'
  feedback?: { done: MessageKey; failed: MessageKey }
  open(): Promise<boolean>
}

/**
 * 菜单里那三枚图标。与 `ReferenceKind.render` 的 `icon` 同一套词汇:
 * 内置浏览器 = 地球,交给系统 = 右上斜箭头,复制 = 两张纸。
 */
const EMBEDDED_ICON = resolveIcon('Globe')
const EXTERNAL_ICON = resolveIcon('ArrowUpRight')
const COPY_ICON = resolveIcon('Copy')

/**
 * **这条 href 是一条本机路径吗**。答路径(可直接交给文件查看器),不是就答 null。
 *
 * 认三种**绝对**写法:markdown 里的 `file:///…`、绝对路径 `/…`、家目录 `~/…`(以及
 * Windows 的 `C:\…`)。
 *
 * **相对路径从 11-25 起也认,但只在给了 `baseDir` 时**。病是用户拿真回复报的:
 * `[table-code-sample.html](scratchpad/table-code-sample.html)` 画成了链接的样子,
 * 点下去什么都不发生 —— 相对地址在这一句上被判成「不是本机路径」,接着落进
 * 「打不开的 scheme」那一档。今天这条会话的工作目录是一格拿得到的事实
 * (`data/files-source` 的 `sessionCwdOf`,由宿主经 `ReferenceHost` 递进来),
 * 基准就不再是猜的。**没有 `baseDir` 时一个字都不变** —— 猜一个基准就是替用户
 * 拍板,与从前同一条。
 *
 * `file://` 解出来的 `pathname` 已去掉 host 与 query/hash;Windows 的
 * `file:///C:/a` 会多一个前导斜杠,这里一并剥掉。相对地址里的 `?query` / `#hash`
 * 不参与拼路径(与 `linkGlyphOf` 判扩展名时同一条)。
 */
export function localFileOf(href: string, baseDir?: string | null): string | null {
  const raw = href.trim()
  if (!raw) return null
  // markdown 的地址按 URL 语义写,空格常常是 `%20`;`file://` 之外那几种也要还原。
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }
  if (/^file:\/\//i.test(raw)) {
    try {
      const url = new URL(raw)
      if (url.protocol !== 'file:') return null
      let path = decodeURIComponent(url.pathname)
      if (/^\/[a-zA-Z]:[\\/]/.test(path)) path = path.slice(1)
      return path || null
    } catch {
      return null
    }
  }
  if (raw.startsWith('~/')) return decode(raw)
  // `//host/path` 是协议相对 URL,不是本机路径。
  if (raw.startsWith('/') && !raw.startsWith('//')) return decode(raw)
  if (/^[a-zA-Z]:[\\/]/.test(raw)) return decode(raw)

  if (!baseDir) return null
  const rel = relativeHrefOf(raw, decode)
  if (!rel) return null
  const joined = joinPosix(baseDir, rel)
  // 尾斜杠是作者说「这是个目录」的那一个字,归一 `..` 会把它吃掉,这里补回去。
  return rel.endsWith('/') ? `${joined.replace(/\/+$/, '')}/` : joined
}

/**
 * 一条**相对** href 里那几个字(已解码、已剥 query/hash),答 null = 它不像一条路径。
 *
 * 判据刻意松:markdown 里一条没有 scheme 的地址本来就只可能是相对路径(锚点
 * `#…` 与协议相对 `//host` 除外)。只多问一句「像不像一条路」—— 带目录段或者
 * 带扩展名 —— 免得把 `[某一段话](某一段话)` 这种正文里常见的误写也当成文件。
 */
function relativeHrefOf(raw: string, decode: (value: string) => string): string | null {
  if (raw.startsWith('#') || raw.startsWith('//')) return null
  // `javascript:` / `mailto:` / `tel:` …… 有 scheme 的都不是相对路径。
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return null
  const cut = raw.split(/[?#]/)[0] ?? ''
  if (!cut) return null
  const rel = decode(cut)
  if (rel.startsWith('/') || rel.startsWith('~/')) return null
  if (!rel.includes('/') && !/\.[A-Za-z0-9]{1,10}$/.test(rel)) return null
  return rel
}

/**
 * 正文里一条链接前面画什么。
 *
 * 本机路径沿用文件那套判据:`.ts` 画 `TS` 字标、`.md` 画 `MD`、目录(尾斜杠)
 * 画文件夹 —— 「点开是什么」在点之前就说得出。网页 / mailto / 打不开的 scheme
 * 各是一枚链接槽位;槽位由图标包覆盖,壳只给兜底。
 *
 * 相对路径只在宿主给了工作目录时才认(`localFileOf` 那一档);没有基准时仍旧
 * 不会替用户猜。
 */
export function linkGlyphOf(href: string, baseDir?: string | null): FileGlyph {
  const path = localFileOf(href, baseDir)
  if (path) {
    const clean = path.split(/[?#]/)[0] ?? path
    if (clean.endsWith('/')) return DIRECTORY_GLYPH
    const name = clean.slice(clean.lastIndexOf('/') + 1) || clean
    return glyphOf(name, 'file')
  }
  if (isWebHref(href)) return LINK_WEB_GLYPH
  if (/^mailto:/i.test(href)) return LINK_MAIL_GLYPH
  return LINK_UNKNOWN_GLYPH
}

/** 只有 http(s) 是内置浏览器的事;别的 scheme 它开不了。 */
export function isWebHref(href: string): boolean {
  return /^https?:\/\//i.test(href)
}

/**
 * 行内链接**允不允许被点**。
 *
 * 判据比「内置浏览器能不能开」宽一格:`mailto:` 交给系统是正当的。别的 scheme
 * (尤其 `javascript:`)一个都不放行 —— 行内链接的地址来自模型正文,它是外来
 * 输入,而网页壳那条 `window.open` 不像桌面主进程那样有 scheme 白名单兜着。
 */
export function isOpenableHref(href: string): boolean {
  return isWebHref(href) || /^mailto:/i.test(href)
}

/**
 * **一份本机文件交给浏览器开有没有意义**(2026-11-27)。
 *
 * 只有 `.html` / `.htm` 有:查看器把一页 html 画成源码,而浏览器画的是那一页
 * 本身 —— 正文里给出 `scratchpad/table-code-sample.html` 这种链接时,人要看的
 * 是渲染结果。「在浏览器中打开」因此只对这两种扩展名摆出来,别的文件交给默认
 * 程序只会重复查看器已经做过的事。
 *
 * 判据只问**扩展名**,不读盘:菜单要在文件还没被打开时就说得出这一行画不画。
 * query / hash 不参与判断(与 `linkGlyphOf` 判扩展名时同一条)。
 */
export function isHtmlFile(path: string): boolean {
  const clean = path.split(/[?#]/)[0] ?? path
  const ext = extensionOf(clean)
  return ext === 'html' || ext === 'htm'
}

/**
 * 复制一条地址 + 说给读屏听。与 `FileActionsMenu.copyPathAnnouncing` 同一句口径:
 * 写剪贴板归 `services/clipboard`,播报归这里,视觉反馈归菜单那一行。
 */
export async function copyLink(href: string): Promise<boolean> {
  const ok = await copyText(href)
  announce(t(ok ? 'common.copied' : 'common.copyFailed'))
  return ok
}

/** 交给内置浏览器开一格。答 false = 这台宿主没有内置浏览器(网页壳 / 单测)。 */
export async function openInEmbeddedBrowser(href: string): Promise<boolean> {
  const { openBrowser } = await import('./browser-launcher')
  return openBrowser(href)
}

/**
 * 交给系统默认浏览器开。桌面走主进程的 `shell.openExternal`(那里只放行
 * http(s) / mailto),网页壳走 `window.open`。失败 = 抛,所以这里收成 boolean。
 */
export async function openInDefaultBrowser(href: string): Promise<boolean> {
  try {
    await openExternal(href)
    return true
  } catch {
    return false
  }
}

/**
 * 这条地址此刻能选哪几种开法,**按菜单里的先后次序**。
 *
 *  · http(s):内置浏览器 ▷ 默认浏览器;
 *  · 别的**可交给系统**的 scheme(`mailto:`):只有默认浏览器(内置浏览器开不了它,
 *    摆一行按不动的项是骗人);
 *  · **一个开法都没有**的 scheme(`javascript:` 等):只剩复制。
 *
 * 最后那一档是 2026-11-26 补的:正文里一条打不开的链接从前是一段**点不动也没有
 * 菜单**的字,于是连「把它复制出来」都做不到。菜单不拿「能不能打开」当门槛 ——
 * 它拿「这条地址有哪些真能做到的动作」当门槛。
 *
 * 「点一下默认怎么走」不在这张表里 —— 那是 `openLink` 的判词(先里的、后外的)。
 */
export function linkActions(href: string): readonly LinkAction[] {
  const actions: LinkAction[] = []
  if (isWebHref(href)) {
    actions.push({
      id: 'embedded',
      labelKey: 'chat.ref.openInEmbeddedBrowser',
      icon: EMBEDDED_ICON,
      open: () => openInEmbeddedBrowser(href),
    })
  }
  if (isOpenableHref(href)) {
    actions.push({
      id: 'default',
      labelKey: 'chat.ref.openInDefaultBrowser',
      icon: EXTERNAL_ICON,
      open: () => openInDefaultBrowser(href),
    })
  }
  actions.push({
    id: 'copy',
    labelKey: 'chat.ref.copyLink',
    icon: COPY_ICON,
    iconTone: 'accent',
    // 就地反馈:菜单不关,这一行自己说「已复制 / 没能复制」。
    feedback: { done: 'common.copied', failed: 'common.copyFailed' },
    open: () => copyLink(href),
  })
  return actions
}

/**
 * **点一下这条链接**(不是菜单):http(s) 先进内置浏览器,开不出来才交给系统;
 * 别的 scheme 直接交给系统。与出处引用逐字同一条路。
 */
export async function openLink(href: string): Promise<boolean> {
  if (isWebHref(href) && (await openInEmbeddedBrowser(href))) return true
  return openInDefaultBrowser(href)
}
