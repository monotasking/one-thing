import { useRef, useState } from 'react'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { ChevronDown, ChevronRight, Ellipsis } from '../../components/icons'
import { ButtonBase } from '../../ui/ButtonBase'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { useInlineEdit } from '../../ui/inline-edit'
import { OpenDot } from '../../ui/OpenDot'
import { IconButton } from '../../ui/IconButton'
import type { TFn } from '../../i18n'
import { glyphOf, isHiddenName } from '../../data/file-icons'
import type { TreeRow } from '../../data/files-source'
import { FileGlyphMark } from '../FileGlyph'
import s from '../FilesPanel.module.css'

export type EntryRow = Extract<TreeRow, { kind: 'entry' }>

export function depthVar(depth: number): CSSProperties {
  return { '--depth': depth } as CSSProperties
}

export function TreeEntryRow({
  row,
  t,
  selected,
  openState,
  onActivate,
  onCurrent,
  onMenu,
  onRestore,
  onDragPointerDown,
  renaming,
}: {
  row: EntryRow
  t: TFn
  selected: boolean
  openState: 'shown' | 'hidden' | null
  onActivate: (viaKeyboard: boolean) => void
  onCurrent: (row: EntryRow, el: HTMLElement | null) => void
  onMenu: (rowRect: () => DOMRect | null) => void
  onRestore?: () => void
  onDragPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
  renaming?: { onCommit: (draft: string) => void; onCancel: () => void }
}) {
  const Caret = row.expanded ? ChevronDown : ChevronRight
  const glyph = glyphOf(row.name, row.type, row.expanded)
  const hidden = isHiddenName(row.name)
  const wrapRef = useRef<HTMLDivElement>(null)

  const rowRect = (): DOMRect | null => wrapRef.current?.getBoundingClientRect() ?? null
  const cls = [s.rowWrap, selected && s.rowSel, hidden && s.rowHidden].filter(Boolean).join(' ')

  return (
    <div
      ref={wrapRef}
      className={cls}
      style={depthVar(row.depth)}
      onContextMenu={(e: ReactMouseEvent) => {
        e.preventDefault()
        onMenu(rowRect)
      }}
      onFocus={() => onCurrent(row, wrapRef.current)}
      onBlur={() => onCurrent(row, null)}
      onPointerDown={onDragPointerDown}
    >
      {renaming ? (
        <div className={s.row} data-file-renaming={row.path}>
          {row.type === 'directory' ? (
            <Caret className={s.caret} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <span className={s.caret} aria-hidden="true" />
          )}
          <FileGlyphMark glyph={glyph} className={s.glyph} />
          <EntryRenameField name={row.name} label={t('files.renameLabel')} {...renaming} />
        </div>
      ) : (
      <ButtonBase
        className={s.row}
        aria-expanded={row.type === 'directory' ? row.expanded : undefined}
        data-file-path={row.path}
        data-file-type={row.type}
        data-file-depth={row.depth}
        data-file-form={glyph.kind}
        data-file-icon={glyph.kind === 'icon' ? glyph.icon : undefined}
        data-file-tone={glyph.kind === 'icon' ? glyph.tone : undefined}
        data-file-brand={glyph.kind === 'brand' ? glyph.brand : undefined}
        data-file-hidden={hidden ? 'true' : undefined}
        data-file-open={openState ?? undefined}
        data-file-selected={selected ? 'true' : undefined}
        onClick={() => onActivate(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
          e.preventDefault()
          onActivate(true)
        }}
      >
        {row.type === 'directory' ? (
          <Caret className={s.caret} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <span className={s.caret} aria-hidden="true" />
        )}
        <FileGlyphMark glyph={glyph} className={s.glyph} />
        <span className={s.rowName}>{row.name}</span>
      </ButtonBase>
      )}
      
      {openState !== null && (
        <span className={s.openDot}>
          <OpenDot
            state={openState}
            label={t('files.openStateHidden')}
            testId="files-open-dot"
            onRestore={onRestore}
          />
        </span>
      )}
      
      <IconButton
        icon={Ellipsis}
        size="xs"
        label={t('files.rowMenu')}
        tip={false}
        className={s.more}
        testId={`files-more:${row.path}`}
        onClick={() => onMenu(rowRect)}
      />
    </div>
  )
}

function EntryRenameField({
  name,
  label,
  onCommit,
  onCancel,
}: {
  name: string
  label: string
  onCommit: (draft: string) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(name)
  const stop = (e: ReactMouseEvent | ReactPointerEvent) => e.stopPropagation()
  return (
    <Field
      label={label}
      labelHidden
      layout="inline"
      size="sm"
      className={s.renameField}
      onClick={stop}
      onPointerDown={stop}
      onContextMenu={stop}
    >
      <EntryRenameInput value={draft} onChange={setDraft} onCommit={() => onCommit(draft)} onCancel={onCancel} placeholder={label} />
    </Field>
  )
}

function EntryRenameInput({
  value,
  onChange,
  onCommit,
  onCancel,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  onCommit: () => void
  onCancel: () => void
  placeholder: string
}) {
  const field = useFieldControlProps()
  const edit = useInlineEdit({ controlId: field.id, onCommit, onCancel })
  return (
    <Input
      {...field}
      {...edit}
      size="sm"
      className={s.renameInput}
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
      data-testid="files-rename-input"
      data-files-rename=""
    />
  )
}
