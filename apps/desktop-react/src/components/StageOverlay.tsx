import { useEffect, useState } from 'react'
import { useStageStore } from '../stage/store'
import { occludedByFull, useWorkbenchStore } from '../workbench/store'
import { stageIdOf } from '../stage/transitions'
import { findItem } from '../stage/items'
import { HostTitle, useHostTitleText } from './HostTitle'
import { renderContent } from '../content'
import { FocusScope } from '../focus/FocusScope'
import { useT } from '../i18n'
import { Menu, MenuItem, MenuSection } from '../ui/Menu'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { resolveIcon, PictureInPicture2, Pin, X } from './icons'
import { exitMs } from './motion'
import { SHELF_SIDE_CHOICES } from '../stage/types'
import type { StageItemSpec } from '../stage/types'
import s from './StageOverlay.module.css'

export function StageOverlay() {
  const t = useT()
  const stageId = useStageStore(stageIdOf)
  const occluded = useWorkbenchStore((st) => occludedByFull(st, null))
  const closeStage = useStageStore((st) => st.closeStage)
  const stageToEdge = useStageStore((st) => st.stageToEdge)
  const stageToFloat = useStageStore((st) => st.stageToFloat)

  const item = findItem(stageId)
  const liveTitle = useHostTitleText(stageId, '')
  const [held, setHeld] = useState<StageItemSpec | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (item) {
      setHeld(item)
      return
    }
    if (!held) return
    const ms = exitMs()
    if (ms === 0) {
      setHeld(null)
      return
    }
    const t = setTimeout(() => setHeld(null), ms)
    return () => clearTimeout(t)
  }, [item, held])


  const shown = item ?? held
  if (!shown) return null
  const leaving = !item
  const Icon = resolveIcon(shown.icon)
  const title = liveTitle || t(shown.titleKey)

  return (
/* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
     * 遮罩点击关闭是**鼠标的顺手路**,不是唯一出口:Esc 已经能关(键盘监听见本文件 /
     * ExposeView 的 escape 分支),关闭按钮也在。规则看不见那条键盘路径,所以它在这里
     * 是误报。刻意不给它 role="button":遮罩不是按钮,报成按钮会让读屏软件念出一个
     * 不存在的控件。 */
    <div
      className={leaving ? `${s.scrim} ${s.scrimLeaving}` : s.scrim}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeStage()
      }}
    >
      <FocusScope scope="stage-layer" owner={shown.id} inert={occluded}>
        {({ scopeProps }) => (
          <>
            <section
              {...scopeProps}
              inert={occluded || undefined}
              className={leaving ? `${s.panel} ${s.leaving}` : s.panel}
              role="dialog"
              aria-label={title}
            >
              <header className={s.header}>
                <Icon className={s.headIcon} strokeWidth={1.75} aria-hidden="true" />
                <HostTitle id={shown.id} fallback={t(shown.titleKey)} className={s.title} />
                <Button
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setMenu({ x: r.left, y: r.bottom })
                  }}
                >
                  <Pin className={s.icon} strokeWidth={1.75} aria-hidden="true" />
                  {t('stage.pinToEdge')}
                </Button>
                <IconButton
                  icon={PictureInPicture2}
                  size="md"
                  onClick={stageToFloat}
                  label={t('stage.toFloat')}
                />
                <IconButton icon={X} size="md" onClick={closeStage} label={t('common.close')} />
              </header>
              <div className={s.body}>{renderContent(shown.id)}</div>
            </section>

            {menu && (
              <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={t('stage.pinToEdge')}>
                <MenuSection>{t('stage.pinToEdge')}</MenuSection>
                {SHELF_SIDE_CHOICES.map((c) => (
                  <MenuItem
                    key={c.value}
                    onClick={() => {
                      stageToEdge(c.value)
                      setMenu(null)
                    }}
                  >
                    {t(c.labelKey)}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </>
        )}
      </FocusScope>
    </div>
  )
}
