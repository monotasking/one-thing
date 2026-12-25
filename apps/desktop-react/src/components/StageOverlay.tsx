import { useEffect, useState } from 'react'
import { FocusScope } from '../focus/FocusScope'
import { useT } from '../i18n'
import { itemIdOfRef } from '../stage/entries'
import { findItem } from '../stage/items'
import { refOfStageId } from '../stage/placement'
import { useStageStore } from '../stage/store'
import { stageIdOf } from '../stage/transitions'
import { contentKindOf, refId } from '../workbench/kinds'
import { renderRef } from '../workbench/render'
import { occludedByFull, useWorkbenchStore } from '../workbench/store'
import { openEntryMenu } from './entries/entry-menu'
import { useHostTitleText } from './HostTitle'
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

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={leaving ? `${s.scrim} ${s.scrimLeaving}` : s.scrim}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeStage()
      }}
    >
      <FocusScope scope="stage-layer" owner={shown} inert={occluded || leaving}>
        {({ scopeProps }) => (
          <section
            {...scopeProps}
            inert={occluded || leaving || undefined}
            className={leaving ? `${s.panel} ${s.leaving}` : s.panel}
            role="dialog"
            aria-label={name ?? live}
            data-header-over={item?.headerOver || undefined}
          >
            <header
              className={s.header}
              onContextMenu={(e) => {
                e.preventDefault()
                openEntryMenu({ target: entryTargetOf(ref), x: e.clientX, y: e.clientY })
              }}
            >
              <PanelTitle id={id} name={name} detail={live === name ? null : live} />
              <span className={s.space} />
              <PanelActions contentRef={ref} hide={closeStage} hideLook="close" />
            </header>
            <div className={s.body}>{renderRef(ref, { visible: true, interactive: !leaving })}</div>
          </section>
        )}
      </FocusScope>
    </div>
  )
}
