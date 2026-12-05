import { useCallback, useState } from 'react'
import { useT } from '../../../i18n'
import { notify } from '../../../services/notify'
import { Tooltip } from '../../../ui/Tooltip'
import { ButtonBase } from '../../../ui/ButtonBase'
import { LinkActionsMenu } from '../../LinkActionsMenu'
import { LocalFileActionsMenu } from '../../LocalFileActionsMenu'
import { isOpenableHref, linkGlyphOf, localFileOf, openLink } from '../../link-open'
import { openFileAt } from '../../viewer/open-target'
import { useReferenceHost } from '../../../references/host-context'
import { FileGlyphMark } from '../../FileGlyph'
import type { FileGlyph } from '../../../data/file-icons'
import s from './InlineRun.module.css'
import type { ReactNode } from 'react'

/**
 * **正文里的一条 markdown 链接**(2026-11-24)。
 *
 * 从 `InlineRun` 的 `link` 那一支搬出来,只为一件事:那一支要带状态(右键菜单
 * 开在哪儿),而 `renderInline` 是一句无状态的分派。
 *
 * ── 两条路,按地址自己说 ──────────────────────────────────────────────────
 *  · **本机文件**(`file:///…`、`/…`、`~/…`、`C:\\…`,以及**有会话工作目录时的
 *    相对路径** —— 11-25 起):图标是文件、点开进查看器,
 *    右键是「打开文件 / 在文件管理器中显示 / 复制路径」(`LocalFileActionsMenu`);
 *    其中 html 多一行「在浏览器中打开」(11-27)—— 查看器画的是源码,人要看的是那一页。
 *  · **网页**(`http(s)` / `mailto:`):点一下 = 默认那条路(先内置、再系统),
 *    右键 = 三种动作(`LinkActionsMenu`)。
 *
 * 判据在 `content/link-open` 的 `localFileOf` 与 `isOpenableHref` 上 —— 地址来自
 * 模型正文,它是外来输入,所以只放行这两类;别的 scheme **开不了**,但仍画成链接的
 * 样子、并出得来那张动作表(11-26 起只剩「复制」那一行,见 `WebLink` 的判词)。
 *
 * ── 为什么是 `<button>` 而不是 `<a href>` ─────────────────────────────────
 * 画 `<a href>` 点了会把整个应用导航走,壳就没了。`ButtonBase` 清掉 UA 那套形,
 * 皮仍归 `InlineRun.module.css` 的 `.link`。
 */
export function InlineLink({ href, children }: { href: string; children: ReactNode }) {
  /*
   * 相对地址的相对谁 = 这条消息所在会话的工作目录(11-25)。宿主的事实由
   * `ReferenceHost` 递下来,中间那几层一个都不认识文件路径;没有 Provider /
   * 没有工作目录时 `cwd` 缺席,`localFileOf` 照旧只认绝对路径。
   */
  const host = useReferenceHost()
  const filePath = localFileOf(href, host.cwd)
  const glyph = linkGlyphOf(href, host.cwd)
  if (filePath) return <LocalFileLink path={filePath} glyph={glyph}>{children}</LocalFileLink>
  return <WebLink href={href} glyph={glyph}>{children}</WebLink>
}

/**
 * 网页链接:左键开(内置 ▷ 系统),右键出那张动作表。
 *
 * **打不开的 scheme 也有菜单**(2026-11-26):从前这一档是一段点不动、也没有
 * 右键的字 —— 连「把这条地址复制出来」都做不到。现在它仍是同一段字(不装成
 * 能开的样子:悬停不铺底),但左键 / 右键 / 键盘都出那张动作表,表里只剩**真能
 * 做到**的那几行(`linkActions` 的判词:开不了就没有「打开」,复制永远在)。
 */
function WebLink({ href, glyph, children }: { href: string; glyph: FileGlyph; children: ReactNode }) {
  const t = useT()
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)

  const failed = useCallback(() => {
    // 路全落空。说一句人话 —— 与出处引用 chip 同一句(来源标不同)。
    void notify({ level: 'warn', source: 'chat.link', title: t('chat.ref.openLinkFailed') })
  }, [t])

  const open = useCallback(() => {
    void openLink(href)
      .then((ok) => {
        if (!ok) failed()
      })
      .catch(() => failed())
  }, [href, failed])

  const openable = isOpenableHref(href)
  const openMenuAt = (x: number, y: number): void => setMenuAt({ x, y })
  /** 键盘那一路没有坐标:菜单摆在按钮底下(与 `FileActionsMenu` 同一手)。 */
  const openMenuUnder = (el: HTMLElement): void => {
    const rect = el.getBoundingClientRect()
    openMenuAt(rect.left, rect.bottom)
  }

  return (
    <>
      <Tooltip content={href}>
        <ButtonBase
          /*
           * 打不开的 scheme 保持 09-02 批 6 那一形:看得出是链接、悬停说得出地址。
           * 但**它现在也接左键** —— 左键开的是菜单,不是那个开不掉的东西。
           */
          className={openable ? s.link : `${s.link} ${s.linkOff}`}
          /* 只有「左键开菜单」那一档才是弹出菜单的按钮;能开的链接左键就是开。 */
          {...(openable ? {} : { 'aria-haspopup': 'menu' as const })}
          onClick={openable ? open : (event) => openMenuUnder(event.currentTarget)}
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openMenuAt(event.clientX, event.clientY)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
            event.preventDefault()
            event.stopPropagation()
            openMenuUnder(event.currentTarget)
          }}
        >
          <FileGlyphMark glyph={glyph} className={s.linkIcon} size="inline" />
          {children}
        </ButtonBase>
      </Tooltip>
      {menuAt && (
        <LinkActionsMenu href={href} x={menuAt.x} y={menuAt.y} onClose={() => setMenuAt(null)} />
      )}
    </>
  )
}

/**
 * 本机文件链接:左键直接进查看器,右键是文件自己那张动作表。
 *
 * 提示说的是**解出来的路径**(`file://` 那一串不是给人读的),走 `Tooltip` 的
 * 文字档 —— 路径是数据不是文案,不进字典。
 */
function LocalFileLink({ path, glyph, children }: { path: string; glyph: FileGlyph; children: ReactNode }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)

  const openMenuAt = (x: number, y: number): void => setMenuAt({ x, y })

  return (
    <>
      <Tooltip content={path}>
        <ButtonBase
          className={s.link}
          onClick={() => openFileAt(path)}
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openMenuAt(event.clientX, event.clientY)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
            const rect = event.currentTarget.getBoundingClientRect()
            event.preventDefault()
            event.stopPropagation()
            openMenuAt(rect.left, rect.bottom)
          }}
        >
          <FileGlyphMark glyph={glyph} className={s.linkIcon} size="inline" />
          {children}
        </ButtonBase>
      </Tooltip>
      {menuAt && (
        <LocalFileActionsMenu
          path={path}
          x={menuAt.x}
          y={menuAt.y}
          onClose={() => setMenuAt(null)}
        />
      )}
    </>
  )
}
