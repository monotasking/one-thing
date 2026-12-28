import { useEffect, useMemo, useRef, useState } from 'react'
import { resolveIcon, Square, Terminal } from '../../components/icons'
import { openFileAt } from '../../content/viewer/open-target'
import { backgroundCommandsBackend, type BackgroundCommandRow, type BackgroundCommandsSlot } from '../../data/background-commands'
import { useAsyncPending } from '../../data/kernel'
import { formatUptime } from '../../format/quantity'
import { useT, type TFn } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { IconButton } from '../../ui/IconButton'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import type { ComposerStrip, StripBarModel } from '../strip'
import { useComposerStoreOf } from '../store'
import { truncate } from '../transitions'
import s from './background.module.css'


const DETAIL_MAX = 32
const OutputIcon = resolveIcon('FileText')
const TICK_MS = 1000

const noRows = (): readonly BackgroundCommandRow[] | undefined => undefined

function useNowWhile(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [active])
  return now
}

export function backgroundStateText(row: BackgroundCommandRow, now: number, t: TFn): string {
  if (row.running) return t('background.running', { duration: formatUptime(now - row.startedAt) })
  if (row.signal !== null) return t('background.killed', { signal: row.signal })
  if (row.exitCode !== null) return t('background.exitCode', { code: row.exitCode })
  return t('background.exited')
}

function toneOf(row: BackgroundCommandRow): StatusDotTone {
  if (row.running) return 'ok'
  return row.signal === null && row.exitCode !== null && row.exitCode !== 0 ? 'bad' : 'idle'
}

export function backgroundBarOf(rows: readonly BackgroundCommandRow[] | undefined, t: TFn): StripBarModel | null {
  if (!rows || rows.length === 0) return null
  const running = rows.filter((row) => row.running)
  const latest = (running.length > 0 ? running : rows)[(running.length > 0 ? running : rows).length - 1]
  const text = running.length > 0 ? t('background.barRunning', { count: running.length }) : t('background.barExited', { count: rows.length })
  return {
    indicator: { kind: 'icon', icon: Terminal, live: running.length > 0 },
    iconOnly: true,
    text,
    tip: `${text} · ${truncate(latest.command, DETAIL_MAX)}`,
    label: t('background.title'),
  }
}

function useBackgroundBar(sessionId: string): StripBarModel | null {
  const t = useT()
  const useCommands = backgroundCommandsBackend().commands?.useCommands ?? noRows
  const rows = useCommands(sessionId)
  return useMemo(() => backgroundBarOf(rows, t), [rows, t])
}

function BackgroundRow({ row, now, slot, sessionId, t }: {
  row: BackgroundCommandRow
  now: number
  slot: BackgroundCommandsSlot
  sessionId: string
  t: TFn
}) {
  const stopping = useAsyncPending(slot.stop, `${sessionId}#${row.number}`)
  return (
    <li className={s.row} data-testid={`background-row-${row.number}`} data-running={row.running ? 'true' : 'false'}>
      <StatusDot tone={toneOf(row)} />
      <span className={s.number}>#{row.number}</span>
      <Tooltip content={row.command}>
        <span className={s.command} data-testid="background-command">{row.command}</span>
      </Tooltip>
      <span className={s.state} data-testid="background-state">{backgroundStateText(row, now, t)}</span>
      <IconButton
        icon={OutputIcon}
        size="sm"
        look="well"
        label={t('background.openOutput', { number: row.number })}
        testId={`background-output-${row.number}`}
        onClick={() => openFileAt(row.outputFile)}
      />
      {row.running && (
        <IconButton
          icon={Square}
          size="sm"
          look="well"
          className={s.stop}
          label={t('background.stop', { number: row.number })}
          testId={`background-stop-${row.number}`}
          aria-busy={stopping}
          onClick={() => {
            if (!stopping) void slot.stop.run({ sessionId, number: row.number })
          }}
        />
      )}
    </li>
  )
}

export function BackgroundList({ slot, sessionId }: { slot: BackgroundCommandsSlot; sessionId: string }) {
  const t = useT()
  const closeDrawer = useComposerStoreOf(sessionId, (st) => st.closeDrawer)
  const rows = slot.useCommands(sessionId) ?? []
  const now = useNowWhile(rows.some((row) => row.running))
  const exited = rows.some((row) => !row.running)
  /*
   * **清空了就自己收起来**(2026-12-26 用户报:展开命令面板点 Clear exited 后留白)。
   * 行被清掉(点 Clear exited 的乐观补丁 / 后端重拉)而条也随之消失时,
   * 抽屉还开着就只剩一个空壳 —— 有内容过才关,初次打开数据还在拉不凑热闹。
   */
  const hadRows = useRef(false)
  useEffect(() => {
    if (rows.length > 0) {
      hadRows.current = true
      return
    }
    if (hadRows.current) closeDrawer()
  }, [rows.length, closeDrawer])
  if (rows.length === 0 && hadRows.current) return null
  return (
    <div className={s.body} data-testid="background-drawer">
      <ul className={s.list} aria-label={t('background.title')}>
        {rows.map((row) => (
          <BackgroundRow key={row.number} row={row} now={now} slot={slot} sessionId={sessionId} t={t} />
        ))}
      </ul>
      {exited && (
        <div className={s.foot}>
          <AsyncButton
            size="sm"
            variant="outline"
            action={slot.clearExited}
            pendingKey={sessionId}
            pendingLabel={t('background.clearing')}
            onClick={() => void slot.clearExited.run({ sessionId })}
            data-testid="background-clear"
          >
            {t('background.clearExited')}
          </AsyncButton>
        </div>
      )}
    </div>
  )
}

function BackgroundDrawer({ sessionId }: { sessionId: string }) {
  const slot = backgroundCommandsBackend().commands
  return slot ? <BackgroundList slot={slot} sessionId={sessionId} /> : null
}

export const backgroundStrip: ComposerStrip = {
  id: 'background',
  order: 2,
  useBar: useBackgroundBar,
  Drawer: BackgroundDrawer,
  requires: 'task',
}
