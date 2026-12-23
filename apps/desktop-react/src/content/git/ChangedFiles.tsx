import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Folder } from '../../components/icons'
import type { GitChangedFile } from '../../data/git-source'
import { useT } from '../../i18n'
import { VirtualList } from '../../ui/VirtualList'
import type { VirtualRow } from '../../ui/VirtualList'
import { ChangeLetter, LineCounts } from './ChangedFileRow'
import { GIT_ROW_H } from './CommitGraph'
import { flatFileRows, treeFileRows } from './git-file-rows'
import s from './GitPanel.module.css'

export function ChangedFiles({
  files,
  flat,
  closed,
  onToggle,
  onOpen,
  onMenu,
}: {
  files: readonly GitChangedFile[]
  flat: boolean
  closed: ReadonlySet<string>
  onToggle: (dir: string) => void
  onOpen: (file: GitChangedFile) => void
  onMenu: (file: GitChangedFile, at: { clientX: number; clientY: number }) => void
}) {
  const t = useT()
  const [active, setActive] = useState<string | null>(null)
  const rows = useMemo(() => (flat ? flatFileRows(files) : treeFileRows(files, closed)), [files, flat, closed])

  const rowAt = (index: number): VirtualRow => {
    const row = rows[index]
    if (row.kind === 'dir') {
      const Caret = row.open ? ChevronDown : ChevronRight
      return {
        key: row.id,
        depth: row.depth,
        open: row.open,
        content: (
          <>
            <Caret className={s.caret} aria-hidden="true" />
            <Folder className={s.rowIcon} aria-hidden="true" />
            <span className={s.name}>{row.name}</span>
          </>
        ),
      }
    }
    return {
      key: row.id,
      depth: row.depth,
      data: { 'data-git-file': row.file.path },
      content: (
        <>
          {!flat && <span className={s.caret} />}
          <ChangeLetter change={row.file.change} />
          <span className={s.name}>
            {row.name}
            {row.dir && <span className={s.dir}>{row.dir}</span>}
          </span>
          <LineCounts lines={row.file.lines} />
        </>
      ),
    }
  }

  return (
    <VirtualList
      role={flat ? 'listbox' : 'tree'}
      label={t('diff.filesSection')}
      count={rows.length}
      rowHeight={GIT_ROW_H}
      active={rows.findIndex((row) => row.id === active)}
      row={rowAt}
      onActiveChange={(index) => setActive(rows[index].id)}
      onPick={(index) => {
        const row = rows[index]
        if (row.kind === 'dir') onToggle(row.id)
        else onOpen(row.file)
      }}
      onFold={(index) => onToggle(rows[index].id)}
      onMenu={(index, at) => {
        const row = rows[index]
        if (row?.kind !== 'file') return
        setActive(row.id)
        onMenu(row.file, at)
      }}
      testId="git-files"
    />
  )
}
