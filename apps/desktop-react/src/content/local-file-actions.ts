import { resolveIcon } from '../components/icons'
import { announce } from '../ui/a11y/live-region'
import { copyText } from '../services/clipboard'
import { notify } from '../services/notify'
import { homePathFailureText, isHomeRelativePath, resolveHomePath } from '../data/files-source'
import { revealPath } from '../data/reveal-path'
import { openLocalPath } from '../platform/host'
import { t } from '../i18n'
import { isHtmlFile } from './link-open'
import { openFileAt } from './viewer/open-target'
import type { FileLocation } from './viewer/open-target'
import type { LucideIcon } from 'lucide-react'
import type { MessageKey } from '../i18n'

/**
 * **一条本机文件的全部动作 —— 唯一一张表**(2026-11-27)。
 *
 * 从前这张表只在 `LocalFileActionsMenu` 里,而它只服务 markdown 行内链接。
 * 屏幕上还有第二处画着同一份东西:正文里一格**路径行内码 / `<ref type="file"/>`**
 * 画出来的 chip(`references/ReferenceChip`)。用户右键它时什么也不发生、只把
 * 文字选中了 —— 那枚 chip 长得与链接一模一样,却只有左键一条路。
 *
 * 所以动作本身搬到这一处,两个宿主都读它:
 *  · `content/LocalFileActionsMenu` 画成菜单(markdown 行内链接的右键);
 *  · `references/kinds/file.ts` 的 `actions` 画成 chip 的右键表。
 * 两处只有「在哪儿弹」不同,「有哪几行、点了做什么」不会再分叉。
 *
 * ── `~` 在这里展开,不在它被写下的地方(2026-11-27)──────────────────────
 * 真机报障:一条 `~/Desktop/x.html` 的链接点开,查看器说
 * `PATH_NOT_ABSOLUTE: … 不是绝对路径;~ 与相对路径由客户端自己解析后再发`。
 * 新后端的契约明写**客户端**负责展开,而渲染层没有 homedir 这个事实 ——
 * 全壳唯一的那一只就是 `data/files-source.resolveHomePath`(病历在它头上)。
 * 所以每一个要落到盘上的动作(打开 / 交给浏览器 / 定位)都先问它;
 * **复制那一行复制原文**(`~/…` 是用户读到的那一条,换成 `/Users/…` 反而更长)。
 */

/** 这一行要做本机动作(交给默认程序 / 在文件管理器里定位)。浏览器壳没有那条口。 */
export interface LocalFileAction {
  id: 'open' | 'browser' | 'reveal' | 'copy'
  labelKey: MessageKey
  icon: LucideIcon
  /** 图标托底那一格用强调色(复制那一行)。 */
  iconTone?: 'accent'
  /** 就地反馈:有它 = 按下不关菜单,这一行自己换成「已复制 / 没能复制」。 */
  feedback?: { done: MessageKey; failed: MessageKey }
  /** 宿主没有本机客户端动作时(**浏览器壳**),这一行要么禁用、要么不摆。 */
  desktopOnly?: true
  /** 做成了没有。失败由这一行自己说那句话(带后端原话),不靠调用方二次翻译。 */
  run(): Promise<boolean>
}

const OPEN_ICON = resolveIcon('FileText')
const BROWSER_ICON = resolveIcon('Globe')
const REVEAL_ICON = resolveIcon('FolderOpen')
const COPY_ICON = resolveIcon('Copy')

/**
 * 把一条可能以 `~` 起笔的路径展成绝对路径。**失败时自己说一句带原话的话**,
 * 答 null = 这一行到此为止(调用方什么都不再做,免得再叠一条通知)。
 */
async function absoluteOf(path: string): Promise<string | null> {
  if (!isHomeRelativePath(path)) return path
  try {
    return await resolveHomePath(path)
  } catch (error) {
    void notify({
      level: 'warn',
      source: 'chat.fileLink',
      title: t('chat.fileLink.openFailed'),
      detail: homePathFailureText(error),
    })
    return null
  }
}

/** 交给系统默认程序(html = 浏览器)。不成就说原话。 */
async function openInBrowser(path: string): Promise<boolean> {
  const abs = await absoluteOf(path)
  if (!abs) return true
  const outcome = await openLocalPath(abs)
  if (outcome.ok || outcome.reason === 'unsupported') return true
  void notify({
    level: 'warn',
    source: 'chat.fileLink',
    title: t('chat.fileLink.openInBrowserFailed'),
    detail: outcome.error,
  })
  return true
}

/** 在文件管理器里定位。不成就把那一句原话交给通知(传输层抛的也算没成)。 */
async function revealInManager(path: string): Promise<boolean> {
  const abs = await absoluteOf(path)
  if (!abs) return true
  try {
    const error = await revealPath(abs)
    if (error) void notify({ level: 'warn', source: 'chat.fileLink', title: error })
  } catch (error) {
    void notify({
      level: 'warn',
      source: 'chat.fileLink',
      title: t('chat.fileLink.openFailed'),
      detail: error instanceof Error ? error.message : undefined,
    })
  }
  return true
}

/**
 * 复制路径 + 说给读屏听。**复制的是原文**(`~/…` 原样),与 `copyLink` 同一句口径:
 * 写剪贴板归 `services/clipboard`,播报归这里,视觉反馈归菜单那一行。
 */
async function copyPath(path: string): Promise<boolean> {
  const ok = await copyText(path)
  announce(t(ok ? 'common.copied' : 'common.copyFailed'))
  return ok
}

/**
 * 这一份文件此刻有哪几行,**按菜单里的先后次序**。
 *
 * html 多「在浏览器中打开」那一行:查看器把那一页画成源码,而浏览器画的才是页面
 * 本身(判据 `isHtmlFile`,只认扩展名,不读盘)。
 */
export function localFileActions(path: string, loc?: FileLocation): readonly LocalFileAction[] {
  const actions: LocalFileAction[] = [
    {
      id: 'open',
      labelKey: 'chat.fileLink.open',
      icon: OPEN_ICON,
      run: async () => {
        // 展开 `~` 归 `openFileAt`(它是所有「打开一个文件」的入口);`loc` 是
        // 那一枚引用自己说的落点(行 / 列 / 符号),菜单里的「打开」不该把它丢掉。
        if (loc) openFileAt(path, loc)
        else openFileAt(path)
        return true
      },
    },
  ]
  if (isHtmlFile(path)) {
    actions.push({
      id: 'browser',
      labelKey: 'chat.fileLink.openInBrowser',
      icon: BROWSER_ICON,
      desktopOnly: true,
      run: () => openInBrowser(path),
    })
  }
  actions.push(
    {
      id: 'reveal',
      labelKey: 'chat.fileLink.reveal',
      icon: REVEAL_ICON,
      desktopOnly: true,
      run: () => revealInManager(path),
    },
    {
      id: 'copy',
      labelKey: 'chat.fileLink.copyPath',
      icon: COPY_ICON,
      iconTone: 'accent',
      feedback: { done: 'common.copied', failed: 'common.copyFailed' },
      run: () => copyPath(path),
    },
  )
  return actions
}
