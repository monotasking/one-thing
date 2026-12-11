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

export function InlineLink({ href, children }: { href: string; children: ReactNode }) {
  const host = useReferenceHost()
  const filePath = localFileOf(href, host.cwd)
  const glyph = linkGlyphOf(href, host.cwd)
  if (filePath) return <LocalFileLink path={filePath} glyph={glyph}>{children}</LocalFileLink>
  return <WebLink href={href} glyph={glyph}>{children}</WebLink>
}

function WebLink({ href, glyph, children }: { href: string; glyph: FileGlyph; children: ReactNode }) {
  const t = useT()
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)

  const failed = useCallback(() => {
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
  const openMenuUnder = (el: HTMLElement): void => {
    const rect = el.getBoundingClientRect()
    openMenuAt(rect.left, rect.bottom)
  }

  return (
    <>
      <Tooltip content={href}>
        <ButtonBase
          className={openable ? s.link : `${s.link} ${s.linkOff}`}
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
