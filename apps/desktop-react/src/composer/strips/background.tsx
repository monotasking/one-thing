import { useEffect, useMemo, useState } from 'react'
import { resolveIcon, Square } from '../../components/icons'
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
import { truncate } from '../transitions'
import s from './background.module.css'

/**
 * **后台命令那一条**(10-26;输入框顶条登记表里的一行,Composer 里不出现它的名字)。AI 用 bash 起的后台命令
 * (开发服务器一类)在这条会话里有几条在跑,条上一眼看得见;点开是每一条的编号、命令、跑了多久或退出码,能看输出、
 * 能停、能把已经退出的清掉。数据层是 `data/background-commands.ts`:这台后端没有后台命令这件事(旧后端)时那一格不交,
 * 这一条永远不出现。
 *
 * ── ① 生命周期 ─────────────────────────────────────────────────────────────
 *  · 条:随 Composer 每次渲染按登记表的次序问一遍(`useBar` 是 hook);订的是这条会话的那一格(挂上就确保问过;
 *    草稿态没有会话,不问、不出现)。推送(环境变了、新编号来了输出、一轮收场、流重连)由数据层标脏重读,条就地换字。
 *  · 抽屉:只在展开时挂载(抽屉槽一次只住一位,后开的顶替先开的),收起即卸载;有在跑的那几秒它起一只一秒一跳的钟
 *    (「已运行」那一格要动),卸载 / 全都退出时停。
 *
 * ── ② UI 生命状态 ──────────────────────────────────────────────────────────
 *  · 还没问到 / 一条都没有:条不出现(不画「正在读」,也不画「没有后台命令」—— 没有就是没有)。
 *  · 有在跑的:绿点 +「2 个后台命令在跑」,淡色半句是最近那一条命令;全都退出了:灰点 +「2 个后台命令已退出」。
 *  · 抽屉里一行一条(按编号):状态点、编号、命令(只截断不换行,全文在悬停提示里)、「已运行 3m」或「退出码 0」/
 *    「被 SIGKILL 停止」、看输出、停止(只在跑着的那一行)。有已退出的才有底下那颗「清掉已退出的」。
 *  · 停不成 / 清不成:一条通知(后端原话),行照旧;清掉是乐观的,失败回滚。
 *  · 超量:抽屉里的列表封顶 `--composer-drawer-max`,自己滚;条上永远只有一句话。
 *
 * ── ③ UI 交互状态 ──────────────────────────────────────────────────────────
 *  · 条:rest / hover / focus / 展开,全归 `StripBar`;Esc 收起抽屉归输入框那一格的 `onEscape`。
 *  · 看输出:`ui/IconButton`,点了按「打开文件」那一档开查看器(同一只 `openFileAt`)。
 *  · 停止:`ui/IconButton`,在飞时 `aria-busy`、再点不发第二发(不禁用,焦点不丢);成了那一行就地变成已退出。
 *  · 清掉已退出的:`ui/AsyncButton`,在飞时换字 + 禁用。
 */

const DETAIL_MAX = 32
const OutputIcon = resolveIcon('FileText')
const TICK_MS = 1000

const noRows = (): readonly BackgroundCommandRow[] | undefined => undefined

/** 有在跑的那几秒里一秒一跳的「此刻」(「已运行」那一格要动);没有在跑的就不起钟。 */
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

/** 一行的状态那一格。 */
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

/** 条上此刻说什么;一条都没有 = 不出现。 */
export function backgroundBarOf(rows: readonly BackgroundCommandRow[] | undefined, t: TFn): StripBarModel | null {
  if (!rows || rows.length === 0) return null
  const running = rows.filter((row) => row.running)
  const latest = (running.length > 0 ? running : rows)[(running.length > 0 ? running : rows).length - 1]
  return {
    indicator: { kind: 'dot', tone: running.length > 0 ? 'ok' : 'idle' },
    text: running.length > 0 ? t('background.barRunning', { count: running.length }) : t('background.barExited', { count: rows.length }),
    detail: truncate(latest.command, DETAIL_MAX),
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
        label={t('background.openOutput', { number: row.number })}
        testId={`background-output-${row.number}`}
        onClick={() => openFileAt(row.outputFile)}
      />
      {row.running && (
        <IconButton
          icon={Square}
          size="sm"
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

function BackgroundList({ slot, sessionId }: { slot: BackgroundCommandsSlot; sessionId: string }) {
  const t = useT()
  const rows = slot.useCommands(sessionId) ?? []
  const now = useNowWhile(rows.some((row) => row.running))
  const exited = rows.some((row) => !row.running)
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
  requires: 'background',
}
