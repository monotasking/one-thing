import { useCallback, useState } from 'react'
import { useT } from '../../../i18n'
import { notify } from '../../../services/notify'
import { Tooltip } from '../../../ui/Tooltip'
import { ButtonBase } from '../../../ui/ButtonBase'
import { LinkActionsMenu } from '../../LinkActionsMenu'
import { LocalFileActionsMenu } from '../../LocalFileActionsMenu'
import { fileLineLabel, isOpenableHref, linkGlyphOf, localFileTargetOf, openLink } from '../../link-open'
import type { LocalFileTarget } from '../../link-open'
import { openFileAt } from '../../viewer/open-target'
import { useReferenceHost } from '../../../references/host-context'
import { FileGlyphMark } from '../../FileGlyph'
import type { FileGlyph } from '../../../data/file-icons'
import s from './InlineRun.module.css'
import type { ReactNode } from 'react'

export function InlineLink({ href, text = '', children }: { href: string; text?: string; children: ReactNode }) {
  const host = useReferenceHost()
  const target = localFileTargetOf(href, host.cwd)
  if (target) return <LocalFileLink target={target} text={text}>{children}</LocalFileLink>
  return <WebLink href={href} glyph={linkGlyphOf(href, host.cwd)}>{children}</WebLink>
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
      <Tooltip content={href} side="top">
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

function LocalFileLink({ target, text, children }: { target: LocalFileTarget; text: string; children: ReactNode }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const { path, ...loc } = target
  const fromHref = fileLineLabel(target)
  const written = /:\d+(?:-\d+)?$/.exec(text)
  const fromText = written && (fromHref === '' || written[0] === fromHref) ? written : null
  const lineLabel = fromText ? fromText[0] : fromHref !== '' && !text.includes(fromHref) ? fromHref : ''
  const name = fromText ? text.slice(0, fromText.index) : children

  const openMenuAt = (x: number, y: number): void => setMenuAt({ x, y })

  return (
    <>
      <ButtonBase
        className={`${s.link} ${s.fileLink}`}
        onClick={() => openFileAt(path, loc)}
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
        {name}
        {lineLabel !== '' && (
          <span className={s.fileLine} data-file-line={lineLabel.slice(1).replace('-', '–')}>
            {lineLabel}
          </span>
        )}
      </ButtonBase>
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
