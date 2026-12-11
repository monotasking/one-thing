import { useMemo, useRef, useState } from 'react'
import { useT } from '../../../../i18n'
import { COPY_FEEDBACK_MS } from '../../../../components/motion'
import { announce } from '../../../../ui/a11y/live-region'
import { resolveIcon } from '../../../../components/icons'
import { IconButton } from '../../../../ui/IconButton'
import type { BlockModel } from '../../../model/blocks'
import { InlineRun } from '../../inline/InlineRun'
import { runBlockAction } from '../../shell/actions'
import { columnToText, numericColumns } from './serialize'
import s from './Table.module.css'

type TableModel = Extract<BlockModel, { kind: 'table' }>

export const TABLE_MAX_COLS = 24

const CopyIcon = resolveIcon('Copy')
const CheckIcon = resolveIcon('Check')

export function Table({ model }: { model: TableModel }) {
  const t = useT()
  const [hoverCol, setHoverCol] = useState<number | null>(null)
  const [copiedCol, setCopiedCol] = useState<number | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const numeric = useMemo(() => numericColumns(model), [model])
  const hiddenCols = Math.max(0, model.head.length - TABLE_MAX_COLS)
  const shown = hiddenCols > 0 ? TABLE_MAX_COLS : model.head.length

  return (
    <table
      className={s.table}
      data-hover-col={hoverCol ?? undefined}
      onMouseLeave={() => setHoverCol(null)}
    >
      
      <thead onMouseLeave={() => setHoverCol(null)}>
        <tr>
          {model.head.slice(0, shown).map((cell, col) => (
            <th
              key={col}
              className={numeric[col] ? `${s.th} ${s.numeric}` : s.th}
              scope="col"
              onMouseEnter={() => setHoverCol(col)}
            >
              <span className={s.headInner}>
                <span className={s.headText}>
                  <InlineRun nodes={cell} />
                </span>
                <IconButton
                  icon={copiedCol === col ? CheckIcon : CopyIcon}
                  size="xs"
                  className={s.colCopy}
                  label={t(copiedCol === col ? 'common.copied' : 'block.action.copyColumn')}
                  onClick={() => {
                    void runBlockAction(
                      { verb: 'copy', what: 'column', text: columnToText(model, col) },
                      {
                        toggleSource: () => undefined,
                        openZoom: () => undefined,
                        runScript: () => Promise.resolve(),
                      },
                    ).then((ok) => {
                      if (ok === undefined) return
                      announce(t(ok ? 'common.copied' : 'common.copyFailed'))
                      if (!ok) return
                      setCopiedCol(col)
                      clearTimeout(copiedTimer.current)
                      copiedTimer.current = setTimeout(() => setCopiedCol(null), COPY_FEEDBACK_MS)
                    })
                  }}
                />
              </span>
            </th>
          ))}
          {hiddenCols > 0 && (
            <th className={`${s.th} ${s.overflowCell}`} scope="col" data-col-overflow={hiddenCols}>
              {t('block.table.moreColumns', { n: hiddenCols })}
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {model.rows.map((row, index) => (
          <tr key={index} className={s.row}>
            {row.slice(0, shown).map((cell, col) => (
              <td key={col} className={numeric[col] ? `${s.td} ${s.numeric}` : s.td}>
                <InlineRun nodes={cell} />
              </td>
            ))}
            {hiddenCols > 0 && <td className={`${s.td} ${s.overflowCell}`} />}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
