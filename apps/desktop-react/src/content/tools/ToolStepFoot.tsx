import { memo, useCallback, useEffect } from 'react'
import { useT } from '../../i18n'
import { terminalListQuery } from '../../data/terminal-source'
import { useQuery } from '../../data/kernel'
import { Button } from '../../ui/Button'
import { Tooltip } from '../../ui/Tooltip'
import { ReferenceChip } from '../../references/ReferenceChip'
import type { ToolRowModel } from '../model/segments'
import '../../references'
import s from './ToolCard.module.css'

export const ToolStepFoot = memo(function ToolStepFoot({ row }: { row: ToolRowModel }) {
  const locations = row.locations
  const terminalId = row.terminalId
  if (!locations?.length && !terminalId) return null
  return (
    <div className={s.foot} data-tool-foot={row.callId}>
      {locations?.map((location, index) => (
        <span
          key={`${location.path}:${location.line ?? ''}:${index}`}
          className={s.footLocation}
          data-tool-location={location.line === undefined ? location.path : `${location.path}:${location.line}`}
        >
          <ReferenceChip
            kindId="file"
            value={{ kind: 'fileRef', path: location.path, ...(location.line === undefined ? {} : { line: location.line }) }}
          />
        </span>
      ))}
      {terminalId && <OpenTerminalButton terminalId={terminalId} />}
    </div>
  )
})

function OpenTerminalButton({ terminalId }: { terminalId: string }) {
  const t = useT()
  const list = useQuery(terminalListQuery)
  useEffect(() => {
    terminalListQuery.invalidate()
    void terminalListQuery.ensure()
  }, [])
  const gone = list.data !== undefined && !list.data.some((info) => info.id === terminalId)

  const open = useCallback(() => {
    if (gone) return
    void import('../terminal-launcher').then((mod) => mod.revealTerminal(terminalId))
  }, [gone, terminalId])

  const button = (
    <Button variant="ghost"
      className={gone ? s.footGone : undefined}
      data-tool-terminal={terminalId}
      aria-disabled={gone || undefined}
      onClick={open}
    >
      {t('chat.tool.openTerminal')}
    </Button>
  )
  return gone ? <Tooltip content={t('chat.tool.terminalGone')}>{button}</Tooltip> : button
}
