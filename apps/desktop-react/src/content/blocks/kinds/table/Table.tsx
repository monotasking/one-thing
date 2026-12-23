import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useT } from '../../../../i18n'
import type { MessageKey } from '../../../../i18n'
import { COPY_FEEDBACK_MS } from '../../../../components/motion'
import { announce } from '../../../../ui/a11y/live-region'
import { resolveIcon } from '../../../../components/icons'
import { IconButton } from '../../../../ui/IconButton'
import type { BlockModel } from '../../../model/blocks'
import { InlineRun } from '../../inline/InlineRun'
import { runBlockAction } from '../../shell/actions'
import { columnToText, numericColumns, rowToText } from './serialize'
import s from './Table.module.css'

type TableModel = Extract<BlockModel, { kind: 'table' }>

const CopyIcon = resolveIcon('Copy')
const CheckIcon = resolveIcon('Check')

const NO_RUNTIME = {
  toggleSource: () => undefined,
  openZoom: () => undefined,
  runScript: () => Promise.resolve(),
}

export function Table({ model }: { model: TableModel }) {
  const t = useT()
  const [copied, setCopied] = useState<string | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const numeric = useMemo(() => numericColumns(model), [model])

  const copy = (key: string, what: 'column' | 'row', text: string) => {
    void runBlockAction({ verb: 'copy', what, text }, NO_RUNTIME).then((ok) => {
      if (ok === undefined) return
      announce(t(ok ? 'common.copied' : 'common.copyFailed'))
      if (!ok) return
      setCopied(key)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(null), COPY_FEEDBACK_MS)
    })
  }

  const copyButton = (key: string, labelKey: MessageKey, onClick: () => void) => (
    <IconButton
      icon={copied === key ? CheckIcon : CopyIcon}
      size="xs"
      look="ink"
      className={s.cellCopy}
      label={t(copied === key ? 'common.copied' : labelKey)}
      data-copied={copied === key ? '' : undefined}
      onClick={onClick}
    />
  )

  return (
    <table className={s.table}>
      <thead>
        <tr data-block-head="">
          {model.head.map((cell, col) => (
            <th key={col} className={numeric[col] ? `${s.th} ${s.numeric}` : s.th} scope="col">
              <CellWithCopy
                copy={copyButton(`col:${col}`, 'block.action.copyColumn', () =>
                  copy(`col:${col}`, 'column', columnToText(model, col)),
                )}
              >
                <InlineRun nodes={cell} />
              </CellWithCopy>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {model.rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, col) =>
              col === 0 ? (
                <td key={col} className={numeric[col] ? `${s.td} ${s.numeric}` : s.td}>
                  <CellWithCopy
                    copy={copyButton(`row:${index}`, 'block.action.copyRow', () =>
                      copy(`row:${index}`, 'row', rowToText(model, index)),
                    )}
                  >
                    <InlineRun nodes={cell} />
                  </CellWithCopy>
                </td>
              ) : (
                <td key={col} className={numeric[col] ? `${s.td} ${s.numeric}` : s.td}>
                  <InlineRun nodes={cell} />
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CellWithCopy({ copy, children }: { copy: ReactNode; children: ReactNode }) {
  return (
    <span className={s.cellInner}>
      <span className={s.cellText}>{children}</span>
      {copy}
    </span>
  )
}
