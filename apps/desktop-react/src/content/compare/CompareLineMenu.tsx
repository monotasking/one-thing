import { useT } from '../../i18n'
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu'
import { copyWithNotice, quoteFileInChat } from '../git/git-open'

export interface LineMenuAt {
  readonly x: number
  readonly y: number
  readonly text: string
  readonly line: number
  readonly endLine: number
}

const rowOf = (node: Node | null): HTMLElement | null => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-row-line]') ?? null

export function lineMenuAt(event: { target: EventTarget; clientX: number; clientY: number }): LineMenuAt | null {
  const row = event.target instanceof Node ? rowOf(event.target) : null
  if (!row) return null
  const selection = window.getSelection()
  const text = selection?.toString() ?? ''
  const ends = text ? [rowOf(selection?.anchorNode ?? null), rowOf(selection?.focusNode ?? null)] : []
  const lines = (ends.every(Boolean) && ends.length > 0 ? ends : [row]).map((one) => Number(one?.dataset.rowLine))
  return { x: event.clientX, y: event.clientY, text: text || (row.textContent ?? ''), line: Math.min(...lines), endLine: Math.max(...lines) }
}

export function CompareLineMenu({ at, path, onOpenFile, onClose }: { at: LineMenuAt; path: string | null; onOpenFile: ((line: number) => void) | undefined; onClose: () => void }) {
  const t = useT()
  const closing = (run: () => unknown) => () => {
    onClose()
    void run()
  }
  return (
    <Menu x={at.x} y={at.y} onClose={onClose} label={t('compare.lineMenu')} minWidth="var(--files-menu-w)">
      <MenuItem disabled={path === null} onClick={closing(() => path && quoteFileInChat(path, { line: at.line, endLine: at.endLine }))}>
        {t('git.quote')}
      </MenuItem>
      <MenuItem onClick={closing(() => copyWithNotice(at.text))}>{t('compare.copy')}</MenuItem>
      <MenuSeparator />
      <MenuItem disabled={!onOpenFile} onClick={closing(() => onOpenFile?.(at.line))}>
        {t('compare.openFile')}
      </MenuItem>
    </Menu>
  )
}
