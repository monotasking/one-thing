import { Menu, MenuItem, MenuSection, MenuSeparator, Submenu } from '../../ui/Menu'
import { useT } from '../../i18n'
import { revealKey, revealMutation } from '../../data/files-source'
import {
  FILE_OPEN_MODES,
  FILE_OPEN_MODE_LABELS,
  useFileOpenMode,
} from '../../data/file-open-mode'
import { openFileInCurrentTarget } from '../viewer/open-target'
import { splitPath } from '../../ui/PathText'
import { copyWithNotice, quoteFileInChat } from '../git/git-open'
import type { GitChangedFile } from '../../data/changes-source'


export interface ChangeActionsTarget {
  file: GitChangedFile
  absPath: string | null
}

export function ChangeActionsMenu({
  target,
  x,
  y,
  onClose,
  onOpenChange,
  onOpenChangeInNewTab,
}: {
  target: ChangeActionsTarget
  x: number
  y: number
  onClose: () => void
  onOpenChange: () => void
  onOpenChangeInNewTab: () => void
}) {
  const t = useT()
  const mode = useFileOpenMode((st) => st.mode)
  const setMode = useFileOpenMode((st) => st.setMode)
  const onDisk = target.absPath !== null && target.file.status !== 'deleted'

  return (
    <Menu x={x} y={y} onClose={onClose} label={t('diff.rowMenu')} minWidth="var(--files-menu-w)">
      <MenuSection>{splitPath(target.file.path).name}</MenuSection>
      
      <MenuItem
        onClick={() => {
          onOpenChange()
          onClose()
        }}
      >
        {t('diff.menuOpenChange')}
      </MenuItem>
      <MenuItem
        onClick={() => {
          onClose()
          onOpenChangeInNewTab()
        }}
      >
        {t('compare.openInNewTab')}
      </MenuItem>
      <MenuItem
        disabled={!onDisk}
        onClick={() => {
          onClose()
          if (target.absPath) openFileInCurrentTarget(target.absPath)
        }}
      >
        {t('diff.menuOpenFile')}
      </MenuItem>

      <MenuSeparator />
      <Submenu label={t('files.openWith')}>
        {FILE_OPEN_MODES.map((option) => (
          <MenuItem
            key={option}
            checked={option === mode}
            onClick={() => {
              setMode(option)
              onClose()
            }}
          >
            {t(FILE_OPEN_MODE_LABELS[option])}
          </MenuItem>
        ))}
      </Submenu>

      <MenuSeparator />
      
      <MenuItem
        disabled={!onDisk}
        onClick={() => {
          onClose()
          if (target.absPath) quoteFileInChat(target.absPath)
        }}
      >
        {t('git.quote')}
      </MenuItem>
      <MenuItem
        onClick={() => {
          onClose()
          void copyWithNotice(target.file.path)
        }}
      >
        {t('git.copyPath')}
      </MenuItem>
      <MenuItem
        disabled={!onDisk}
        onClick={() => {
          onClose()
          const at = target.absPath
          if (!at || revealMutation.isPending(revealKey(at))) return
          void revealMutation.run(at)
        }}
      >
        {t('files.reveal')}
      </MenuItem>
    </Menu>
  )
}
