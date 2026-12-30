import { useCallback, useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { DEFAULT_PANEL_VISIBILITY } from '../content/visibility'
import { nativeCoverProps } from '../ui/native-cover'
import { FocusScope } from '../focus/FocusScope'
import { useT } from '../i18n'
import { itemIdOfRef } from '../stage/entries'
import { findItem } from '../stage/items'
import { refOfStageId } from '../stage/placement'
import { useStageStore } from '../stage/store'
import { stageIdOf } from '../stage/transitions'
import type { StageItemSpec } from '../stage/types'
import { IconButton } from '../ui/IconButton'
import { Popover } from '../ui/Popover'
import { contentKindOf, refId, stripHeaderOf } from '../workbench/kinds'
import type { ContentRef } from '../workbench/kinds'
import { renderRef } from '../workbench/render'
import { occludedByFull, useWorkbenchStore } from '../workbench/store'
import { openEntryMenu } from './entries/entry-menu'
import { useHostTitleText } from './HostTitle'
import { X } from './icons'
import { exitMs } from './motion'
import { entryTargetOf, PanelActions } from './PanelActions'
import { PanelTitle } from './PanelTitle'
import s from './StageOverlay.module.css'

export function StageOverlay() {
  const t = useT()
  const stageId = useStageStore(stageIdOf)
  const occluded = useWorkbenchStore((st) => occludedByFull(st, null))
  const closeStage = useStageStore((st) => st.closeStage)
  const [held, setHeld] = useState<string | null>(null)

  useEffect(() => {
    if (stageId) {
      setHeld(stageId)
      return
    }
    if (!held) return
    const ms = exitMs()
    if (ms === 0) {
      setHeld(null)
      return
    }
    const timer = setTimeout(() => setHeld(null), ms)
    return () => clearTimeout(timer)
  }, [stageId, held])

  const shown = stageId ?? held
  const ref = shown === null ? null : refOfStageId(shown)
  const itemId = ref ? itemIdOfRef(ref) : null
  const item = findItem(itemId)
  const name = item ? t(item.titleKey) : null
  const id = ref ? refId(ref) : ''
  const live = useHostTitleText(id, ref ? contentKindOf(ref.kind)?.title(ref).text ?? ref.key : '')
  if (!shown || !ref) return null
  const leaving = !stageId
  if (item?.panel === 'popover') {
    return leaving ? null : <PanelPopover itemId={item.id} label={name ?? live} contentRef={ref} onClose={closeStage} />
  }
  const dialog = item?.panel === 'dialog'
  const Header = dialog ? stripHeaderOf(ref) : undefined

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      {...nativeCoverProps}
      className={leaving ? `${s.scrim} ${s.scrimLeaving}` : s.scrim}
      data-clear={dialog || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeStage()
      }}
    >
      <FocusScope scope="stage-layer" owner={shown} commands={{ 'tab.close': closeStage }} inert={occluded || leaving}>
        {({ scopeProps }) => (
          <section
            {...scopeProps}
            inert={occluded || leaving || undefined}
            className={leaving ? `${s.panel} ${s.leaving}` : s.panel}
            role="dialog"
            aria-label={name ?? live}
            data-panel-kind={item?.panel}
            data-header-bar={item?.headerBar || undefined}
            style={dialog ? dialogStyle(item.dialogSize) : undefined}
          >
            <header
              className={s.header}
              onContextMenu={(e) => {
                e.preventDefault()
                openEntryMenu({ target: entryTargetOf(ref), x: e.clientX, y: e.clientY })
              }}
            >
              {Header ? <Header contentRef={ref} /> : <PanelTitle contentRef={ref} label={live} />}
              <span className={s.space} />
              {dialog ? (
                <IconButton icon={X} size="xs" label={t('common.close')} testId="panel-hide" onClick={closeStage} />
              ) : (
                <PanelActions contentRef={ref} hide={closeStage} hideLook="close" />
              )}
            </header>
            <div className={s.body}>{renderRef(ref, { visible: true, interactive: !leaving, headerInStrip: Header !== undefined })}</div>
          </section>
        )}
      </FocusScope>
    </div>
  )
}

function dialogStyle(size: StageItemSpec['dialogSize']): CSSProperties | undefined {
  if (!size) return undefined
  return { width: `min(${size.w}px, var(--dialog-room))`, height: size.h ? `min(${size.h}px, var(--dialog-room))` : 'auto' }
}

function onScreen(el: Element | null): Element | null {
  return el && !el.closest('[inert]') && el.getBoundingClientRect().width > 0 ? el : null
}

function PanelPopover({
  itemId,
  label,
  contentRef,
  onClose,
}: {
  itemId: string
  label: string
  contentRef: ContentRef
  onClose: () => void
}) {
  const entry = useCallback(() => document.querySelector(`[data-entry="${itemId}"]`), [itemId])
  const anchor = useCallback(
    () => (onScreen(entry()) ?? onScreen(document.querySelector('[data-shelf-toggle="left"]')))?.getBoundingClientRect() ?? null,
    [entry],
  )
  return (
    <Popover x={0} y={0} anchor={anchor} anchorPlace="above-start" trigger={entry} label={label} testId={`panel-pop-${itemId}`} onClose={onClose}>
      <div className={s.popBody}>{renderRef(contentRef, DEFAULT_PANEL_VISIBILITY)}</div>
    </Popover>
  )
}
