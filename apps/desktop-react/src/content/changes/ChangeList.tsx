import { ButtonBase } from '../../ui/ButtonBase'
import { OpenDot } from '../../ui/OpenDot'
import { useRowWindow } from '../files/useRowWindow'
import type { GitChangedFile, GitFileStatus } from '../../data/changes-source'
import type { MessageKey } from '../../i18n'
import s from './ChangesPanel.module.css'


const STATUS_LETTER: Readonly<Record<GitFileStatus, string>> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  untracked: '?',
  conflicted: '!',
  typechange: 'T',
}

const STATUS_TONE: Readonly<Partial<Record<GitFileStatus, string>>> = {
  added: s.toneAdd,
  untracked: s.toneAdd,
  deleted: s.toneDel,
  conflicted: s.toneWarn,
}

export const STATUS_LABEL: Readonly<Record<GitFileStatus, MessageKey>> = {
  modified: 'diff.statusM',
  added: 'diff.statusA',
  deleted: 'diff.statusD',
  renamed: 'diff.statusR',
  copied: 'diff.statusC',
  untracked: 'diff.statusU',
  conflicted: 'diff.statusX',
  typechange: 'diff.statusT',
}

export function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf('/')
  if (at < 0) return { dir: '', name: path }
  return { dir: path.slice(0, at + 1), name: path.slice(at + 1) }
}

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
        const letter = STATUS_LETTER[file.status] ?? '·'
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
              <span className={`${s.letter} ${STATUS_TONE[file.status] ?? ''}`} aria-hidden="true">
                {letter}
              </span>
              
              <span className="visually-hidden">{t(STATUS_LABEL[file.status])}</span>
              <span className={s.path}>
                
                {at.dir && <span className={s.pathDir}>{at.dir}</span>}
                <span className={s.pathName}>{at.name}</span>
                
                {file.oldPath && <span className={s.pathOld}>{t('diff.renamedFrom', { from: file.oldPath })}</span>}
              </span>
              {file.binary ? (
                <span className={s.statBinary}>{t('diff.binaryShort')}</span>
              ) : (
                <span className={s.stat}>
                  {file.add ? <span className={s.statAdd}>{`+${file.add}`}</span> : null}
                  {file.del ? <span className={s.statDel}>{`−${file.del}`}</span> : null}
                </span>
              )}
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
