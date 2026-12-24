import { ButtonBase } from '../../ui/ButtonBase'
import { OpenDot } from '../../ui/OpenDot'
import { useRowWindow } from '../files/useRowWindow'
import { splitPath } from '../../ui/PathText'
import { ChangedName } from '../git/ChangedName'
import type { GitChangedFile } from '../../data/changes-source'
import type { MessageKey } from '../../i18n'
import s from './ChangesPanel.module.css'


export interface ChangeListProps {
  files: readonly GitChangedFile[]
  active: number
  onSelect: (index: number) => void
  onOpen: (file: GitChangedFile, viaKeyboard: boolean) => void
  openStateOf: (file: GitChangedFile) => 'shown' | 'hidden' | null
  onRestore: (file: GitChangedFile) => void
  onMenu: (file: GitChangedFile, origin: { clientX: number; clientY: number }) => void
  rowRef: (index: number) => (el: HTMLElement | null) => void
  t: (key: MessageKey, vars?: Record<string, string | number>) => string
  bodyRef: (el: HTMLDivElement | null) => void
}

export function ChangeList({
  files,
  active,
  onSelect,
  onOpen,
  openStateOf,
  onRestore,
  onMenu,
  rowRef,
  t,
  bodyRef,
}: ChangeListProps) {
  const win = useRowWindow(files)
  const start = win.shown.length > 0 ? files.indexOf(win.shown[0]) : 0
  const attach = (el: HTMLDivElement | null) => {
    win.bodyRef.current = el
    bodyRef(el)
  }

  return (
    <div
      className={s.list}
      ref={attach}
      id="changes-list-column"
      role="group"
      aria-label={t('diff.filesSection')}
      data-testid="changes-list"
      onScroll={win.onScroll}
    >
      
      {win.padTop > 0 && <div style={{ height: win.padTop }} aria-hidden="true" />}
      {win.shown.map((file, offset) => {
        const index = start + offset
        const at = splitPath(file.path)
        const openState = openStateOf(file)
        return (
          <div
            key={file.path}
            className={`${s.rowWrap} ${index === active ? s.rowSel : ''}`}
            onContextMenu={(e) => {
              e.preventDefault()
              onSelect(index)
              onMenu(file, e)
            }}
          >
            <ButtonBase
              ref={rowRef(index) as (el: HTMLButtonElement | null) => void}
              className={s.row}
              data-change-path={file.path}
              data-change-status={file.status}
              data-change-selected={index === active ? 'true' : undefined}
              data-change-open={openState ?? undefined}
              onClick={() => {
                onSelect(index)
                onOpen(file, false)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
                e.preventDefault()
                onSelect(index)
                onOpen(file, true)
              }}
            >
              <ChangedName name={at.name} dir={at.dir} change={file.status} from={file.oldPath ?? null} />
            </ButtonBase>
            
            {openState !== null && (
              <span className={s.openDot}>
                <OpenDot
                  state={openState}
                  label={t('files.openStateHidden')}
                  testId={`changes-open-dot:${file.path}`}
                  onRestore={() => onRestore(file)}
                />
              </span>
            )}
          </div>
        )
      })}
      {win.padBottom > 0 && <div style={{ height: win.padBottom }} aria-hidden="true" />}
    </div>
  )
}
