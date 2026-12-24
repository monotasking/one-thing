import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsDownUp, FileText } from '../../components/icons'
import type { LucideIcon } from '../../components/icons'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Popover } from '../../ui/Popover'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Separator } from '../../ui/Separator'
import type { SpaceRule } from './compare-layout'
import { useCompareOptions } from './compare-options'
import type { CompareOptions } from './compare-options'
import s from './CompareView.module.css'

const SPACES: Readonly<Record<SpaceRule, MessageKey>> = { exact: 'compare.spacesExact', ends: 'compare.spacesEnds', all: 'compare.spacesAll' }
const MARKS: Readonly<Record<CompareOptions['marks'], MessageKey>> = { words: 'compare.markWords', lines: 'compare.markLines' }

function choices<T extends string>(labels: Readonly<Record<T, MessageKey>>, t: ReturnType<typeof useT>) {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: t(labels[value]) }))
}

function FilePicker({ label, disabled, children }: { label: string; disabled: boolean; children: (close: () => void) => ReactNode }) {
  const t = useT()
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <>
      <Button ref={ref} variant="ghost" size="sm" className={s.counter} disabled={disabled} aria-expanded={open} aria-label={t('compare.pickFile', { place: label })} data-testid="compare-pick" onClick={() => setOpen((was) => !was)}>
        {label}
      </Button>
      {open && (
        <Popover x={0} y={0} anchor={() => ref.current?.getBoundingClientRect() ?? null} owner={ref} onClose={close} label={t('diff.filesSection')} testId="compare-files">
          <div className={s.files}>{children(close)}</div>
        </Popover>
      )}
    </>
  )
}

export interface CompareToolbarProps {
  readonly place: string
  readonly count: number
  readonly narrow: boolean
  readonly hasLines: boolean
  readonly moves: Readonly<Record<'previousChange' | 'nextChange' | 'previousFile' | 'nextFile' | 'openFile', (() => void) | undefined>>
  readonly pickFile: ((close: () => void) => ReactNode) | null
}

export function CompareToolbar({ place, count, narrow, hasLines, moves, pickFile }: CompareToolbarProps) {
  const t = useT()
  const { view, spaces, marks, foldSame, choose } = useCompareOptions()
  const move = (icon: LucideIcon, label: MessageKey, run: (() => void) | undefined, testId: string) => (
    <IconButton icon={icon} size="md" label={t(label)} tip={false} disabled={!run} onClick={run} testId={testId} />
  )
  return (
    <div className={s.tools} role="toolbar" aria-label={t('compare.tools')}>
      {move(ArrowUp, 'compare.previousChange', moves.previousChange, 'compare-previous')}
      {move(ArrowDown, 'compare.nextChange', moves.nextChange, 'compare-next')}
      <Separator orientation="vertical" className={s.rule} />
      {move(ChevronLeft, 'compare.previousFile', moves.previousFile, 'compare-previous-file')}
      <FilePicker label={place} disabled={!pickFile}>
        {(close) => pickFile?.(close)}
      </FilePicker>
      {move(ChevronRight, 'compare.nextFile', moves.nextFile, 'compare-next-file')}
      <Separator orientation="vertical" className={s.rule} />
      {move(FileText, 'compare.openFile', moves.openFile, 'compare-open-file')}
      <Separator orientation="vertical" className={s.rule} />
      <Segmented
        label={t('compare.view')}
        disabled={narrow || !hasLines}
        value={narrow ? 'merged' : view}
        options={[
          { value: 'split', label: t('compare.split') },
          { value: 'merged', label: t('compare.merged') },
        ]}
        onChange={(next) => choose({ view: next })}
      />
      {!narrow && (
        <>
          <Select className={s.choice} label={t('compare.spaces')} size="sm" disabled={!hasLines} value={spaces} options={choices(SPACES, t)} onChange={(next) => choose({ spaces: next as SpaceRule })} />
          <Select className={s.choice} label={t('compare.marks')} size="sm" disabled={!hasLines} value={marks} options={choices(MARKS, t)} onChange={(next) => choose({ marks: next as CompareOptions['marks'] })} />
        </>
      )}
      <IconButton icon={ChevronsDownUp} size="md" label={t('compare.foldSame')} tip={false} pressed={foldSame} disabled={!hasLines} onClick={() => choose({ foldSame: !foldSame })} testId="compare-fold" />
      {hasLines && <span className={s.count}>{t('compare.count', { count })}</span>}
    </div>
  )
}
