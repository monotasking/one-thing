import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, X } from '../../components/icons'
import { thinkingLabel, thinkingRungOf } from '../../composer/transitions'
import { useCurrentModelSelection, useModelWindow, useProviderOptions, useThinkingState } from '../../data/models-source'
import { permissionModeBackend, type PermissionMode } from '../../data/permission-mode'
import { sessionContextBackend, type ContextRow, type ContextToolGroup, type SessionContextSlot, type SessionContextView } from '../../data/session-context'
import { useProjectDrawer, useProjectDrawerStore } from '../../expose/project-drawer'
import { useIsProject } from '../../expose/components/ProjectView'
import { FocusScope } from '../../focus/FocusScope'
import { formatQuantity } from '../../format/quantity'
import { useT, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { HelpTip } from '../../ui/HelpTip'
import { IconButton } from '../../ui/IconButton'
import { Meter } from '../../ui/Meter'
import { Segmented } from '../../ui/Segmented'
import { SideDrawer } from '../../ui/SideDrawer'
import { closeSessionContext, escapeSessionContext, useSessionContextOpen } from './session-context-drawer'
import { SessionContextFullText, SessionContextFullTextActions } from './SessionContextFullText'
import s from './SessionContextDrawer.module.css'

/**
 * **上下文明细:这一轮给 AI 带了什么**(10-26;比稿 S4-c「会话环境」候选甲:点输入框旁的读数环 →「明细」,在聊天右边的
 * 抽屉里看,不离开对话)。外壳是库件 `ui/SideDrawer`(与项目抽屉同一副),登记在 `session-context-asides.tsx`
 * (`place: 'side'`),会话叶只读表。数据层是 `data/session-context.ts`:这台后端答不出(旧后端)时那一格不交,
 * 这一条抽屉不在场,读数环也没有「明细」。
 *
 * 五节:谁在回答(模型、思考档、对话规则、权限)、每次都带的说明(system 各段)、每轮附上的现况(环境块)、能用的工具
 * (按来源分组)、对话历史。每一块写名字、来自谁、占上一次请求多少;能展开的点开看 AI 实际看到的原文。
 *
 * ── 右边一次只开一条抽屉 ───────────────────────────────────────────────────
 * 项目会话右边还有项目抽屉;两条同时开,窄会话叶里会叠在一处。所以后开的那条把先开的收起:这一条打开时项目抽屉开着就
 * 收起它;项目抽屉打开时这一条收起。判据只在这里(项目抽屉那边不认识这一条)。
 *
 * ── ① 生命周期 ─────────────────────────────────────────────────────────────
 *  · 挂载:会话叶外框在场(新后端)时每一格会话叶都挂一份外壳(宽 0、`inert`),跟着会话叶走,换宿主不重挂;换会话 =
 *    会话叶那一格重挂,它跟着。**身子**只在开着与收的动画里挂着(件自己管),收完卸掉、不再订数据。
 *  · 取数:开着才问(数据层的 hook 收 `active`);问过的留在缓存里,再开先画旧的、后台对账。推送(说明变了、一轮收场、
 *    加载了工具、流重连)由数据层标脏,开着就就地换数。
 *  · 展开了哪几块是身子自己的状态,收起就忘。
 *
 * ── ② UI 生命状态 ──────────────────────────────────────────────────────────
 *  · 第一次还没答上:一句「正在读…」(纯文字,不转圈);答不上:一句「读不到」+ 后端原话。
 *  · 还没发过请求:顶上写「第一次发送后才知道各占多少」,各块照列、没有百分比。
 *  · 发过:顶上一条上下文用量(与读数环同一个数 / 模型窗口),五节各写占比;某一块上一次请求里没有就不写数。
 *  · 某节空着(没有工具、没有现况):那一节写「没有」。超量:身子自己滚;原文封顶 `--session-context-text-max`、自己滚。
 *
 * ── ③ UI 交互状态 ──────────────────────────────────────────────────────────
 *  · 能展开的一行是一颗结构性按钮(`ui/ButtonBase`):rest / hover(`--st-hover`)/ focus(全局环)/ 展开(箭头转 90°,
 *    `aria-expanded`);不能展开的行不是按钮。收起钮是 `ui/IconButton`。
 *  · 键盘:Tab 走各行、Space / ↵ 展开收起;Esc 收起抽屉(作用域 `sessionContext` 的 `onEscape`),焦点回打开它的那一处。
 *  · 动效:开合跟 `ui/SideDrawer`;箭头转动 `--dur-settle`,动效档「无」归零。
 */

const NO_MODE = (): PermissionMode | undefined => undefined

/** 占上一次请求多少:不到 1% 写「<1%」;不知道答 null。 */
export function shareText(tokens: number | null, total: number | null): string | null {
  if (tokens === null || total === null || total <= 0) return null
  const pct = (tokens / total) * 100
  return pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`
}

function Section({ title, share, help, children, testId }: { title: string; share: string | null; help?: string; children: ReactNode; testId: string }) {
  return (
    <section className={s.section} data-testid={testId}>
      <h3 className={s.sectionHead}>
        <span className={s.sectionTitle}>{title}</span>
        {help && <HelpTip content={help} />}
        {share && <span className={s.share}>{share}</span>}
      </h3>
      {children}
    </section>
  )
}

function Row({ row, total, open, onToggle, t }: { row: ContextRow; total: number | null; open: boolean; onToggle: (id: string) => void; t: TFn }) {
  const share = shareText(row.tokens, total)
  const line = (
    <>
      {row.text !== null && <ChevronRight className={s.chevron} strokeWidth={2} aria-hidden="true" />}
      <span className={s.name}>{row.name}</span>
      {row.source && <span className={s.source}>{t('sessionContext.from', { name: row.source })}</span>}
      {share && <span className={s.rowShare}>{share}</span>}
    </>
  )
  return (
    <div className={s.item} data-testid={`session-context-row-${row.id}`}>
      {row.text === null ? (
        <div className={`${s.row} ${s.rowStatic}`}>{line}</div>
      ) : (
        <ButtonBase className={s.row} aria-expanded={open} onClick={() => onToggle(row.id)} data-testid="session-context-toggle">
          {line}
        </ButtonBase>
      )}
      {open && row.text !== null && (
        <pre className={s.text} data-testid="session-context-text">
          {row.text || t('sessionContext.emptyText')}
        </pre>
      )}
    </div>
  )
}

function ToolGroups({ groups, total, expanded, onToggle, t }: { groups: readonly ContextToolGroup[]; total: number | null; expanded: ReadonlySet<string>; onToggle: (id: string) => void; t: TFn }) {
  if (groups.length === 0) return <p className={s.none}>{t('sessionContext.none')}</p>
  return (
    <>
      {groups.map((group) => (
        <div key={group.id} className={s.group} data-testid={`session-context-tools-${group.id}`}>
          <div className={s.sourceHead}>
            <span className={s.groupName}>{group.source}</span>
            {shareText(group.tokens, total) && <span className={s.rowShare}>{shareText(group.tokens, total)}</span>}
          </div>
          {group.tools.map((tool) => (
            <Row
              key={tool.name}
              row={{ id: `tool:${tool.name}`, name: tool.name, source: null, tokens: tool.tokens, text: tool.description }}
              total={total}
              open={expanded.has(`tool:${tool.name}`)}
              onToggle={onToggle}
              t={t}
            />
          ))}
        </div>
      ))}
    </>
  )
}

function Rows({ rows, total, expanded, onToggle, t }: { rows: readonly ContextRow[]; total: number | null; expanded: ReadonlySet<string>; onToggle: (id: string) => void; t: TFn }) {
  if (rows.length === 0) return <p className={s.none}>{t('sessionContext.none')}</p>
  return (
    <>
      {rows.map((row) => (
        <Row key={row.id} row={row} total={total} open={expanded.has(row.id)} onToggle={onToggle} t={t} />
      ))}
    </>
  )
}

/** 谁在回答:模型、思考、对话规则、权限。前两格与权限读的是输入框那几颗药丸读的同一份。 */
function Who({ sessionId, view, t }: { sessionId: string; view: SessionContextView; t: TFn }) {
  const selection = useCurrentModelSelection(sessionId)
  const providers = useProviderOptions(sessionId)
  const thinking = useThinkingState(selection)
  const rung = thinkingRungOf(thinking)
  const useMode = permissionModeBackend().mode?.useMode ?? NO_MODE
  const mode = useMode(sessionId)
  const provider = providers.find((option) => option.id === selection?.provider)?.name || selection?.provider
  const rows: Array<[string, string]> = [
    [t('sessionContext.model'), selection ? `${provider} · ${selection.model}` : t('composer.modelUnset')],
    [t('sessionContext.thinking'), rung ? thinkingLabel(t, rung, thinking.levelLabels) : t('sessionContext.noThinking')],
  ]
  if (view.rules) rows.push([t('sessionContext.rules'), view.rules.builtin ? t('sessionContext.builtin') : view.rules.name])
  if (mode) rows.push([t('sessionContext.permission'), t(mode.direct ? 'composer.permissionDirect' : 'composer.permissionAsk')])
  return (
    <dl className={s.who} data-testid="session-context-who">
      {rows.map(([key, value]) => (
        <div key={key} className={s.whoRow}>
          <dt className={s.whoKey}>{key}</dt>
          <dd className={s.whoValue}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Usage({ sessionId, view, t }: { sessionId: string; view: SessionContextView; t: TFn }) {
  const windowTokens = useModelWindow(useCurrentModelSelection(sessionId))
  if (!view.measured || view.usedTokens === null) return <p className={s.lead} data-testid="session-context-unmeasured">{t('sessionContext.unmeasured')}</p>
  const pct = windowTokens ? Math.round((view.usedTokens / windowTokens) * 100) : null
  const text = pct === null
    ? t('meter.contextNoWindow', { used: formatQuantity(view.usedTokens) })
    : t('meter.contextValue', { used: formatQuantity(view.usedTokens), max: formatQuantity(windowTokens ?? 0), pct })
  return (
    <div className={s.usage} data-testid="session-context-usage">
      <div className={s.usageLine}>
        <span>{t('sessionContext.lastRequest')}</span>
        <span className={s.usageValue}>{text}</span>
      </div>
      {windowTokens && <Meter value={view.usedTokens} max={windowTokens} label={t('composer.context')} valueText={text} size="sm" />}
    </div>
  )
}

function Parts({ sessionId, slot, t }: { sessionId: string; slot: SessionContextSlot; t: TFn }) {
  const read = slot.useContext(sessionId, true)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const view = read.view
  if (!view) {
    return (
      <p className={s.lead} data-testid="session-context-state">
        {read.phase === 'error' ? t('sessionContext.failed', { reason: read.error ?? '' }) : t('sessionContext.loading')}
      </p>
    )
  }
  const total = view.estimatedTokens
  return (
    <>
      <Usage sessionId={sessionId} view={view} t={t} />
      <Section title={t('sessionContext.who')} share={null} testId="session-context-section-who">
        <Who sessionId={sessionId} view={view} t={t} />
      </Section>
      <Section title={t('sessionContext.system')} share={shareText(view.systemTokens, total)} testId="session-context-section-system">
        <Rows rows={view.system} total={total} expanded={expanded} onToggle={toggle} t={t} />
      </Section>
      <Section title={t('sessionContext.turn')} share={shareText(view.turnTokens, total)} help={t('sessionContext.turnHelp')} testId="session-context-section-turn">
        <Rows rows={view.turn} total={total} expanded={expanded} onToggle={toggle} t={t} />
      </Section>
      <Section title={t('sessionContext.tools')} share={shareText(view.toolsTokens, total)} testId="session-context-section-tools">
        <ToolGroups groups={view.tools} total={total} expanded={expanded} onToggle={toggle} t={t} />
      </Section>
      <Section title={t('sessionContext.history')} share={shareText(view.historyTokens, total)} testId="session-context-section-history">
        <Rows rows={view.history} total={total} expanded={expanded} onToggle={toggle} t={t} />
      </Section>
    </>
  )
}

type ContextMode = 'parts' | 'full'

function Body({ sessionId, slot, t }: { sessionId: string; slot: SessionContextSlot; t: TFn }) {
  const [mode, setMode] = useState<ContextMode>('parts')
  const preview = slot.useRequestPreview(sessionId, mode === 'full')
  return (
    <>
      <div className={s.modes}>
        <Segmented<ContextMode>
          options={[
            { value: 'parts', label: t('sessionContext.viewParts') },
            { value: 'full', label: t('sessionContext.viewFull') },
          ]}
          value={mode}
          onChange={setMode}
          label={t('sessionContext.viewLabel')}
          data-testid="session-context-mode"
        />
        {mode === 'full' && <SessionContextFullTextActions sessionId={sessionId} read={preview} t={t} />}
      </div>
      <div className={s.pane} hidden={mode !== 'parts'}>
        <Parts sessionId={sessionId} slot={slot} t={t} />
      </div>
      {mode === 'full' && <SessionContextFullText read={preview} t={t} />}
    </>
  )
}

/** 右边一次只开一条:后开的把先开的收起(判词在文件头)。 */
function useOneSideDrawer(sessionId: string, open: boolean): void {
  const isProject = useIsProject(sessionId)
  const projectOpen = useProjectDrawer(sessionId).open && isProject
  const last = useRef({ open, projectOpen })
  useEffect(() => {
    const before = last.current
    last.current = { open, projectOpen }
    if (open && !before.open && projectOpen) useProjectDrawerStore.getState().close(sessionId)
    else if (projectOpen && !before.projectOpen && open) closeSessionContext(sessionId)
  }, [sessionId, open, projectOpen])
}

function Drawer({ sessionId, slot }: { sessionId: string; slot: SessionContextSlot }) {
  const t = useT()
  const open = useSessionContextOpen(sessionId)
  const rootRef = useRef<HTMLElement | null>(null)
  useOneSideDrawer(sessionId, open)
  const onEscape = useCallback(() => escapeSessionContext(sessionId), [sessionId])
  const restingTarget = useCallback(() => rootRef.current?.querySelector<HTMLElement>('[data-testid="session-context-close"]') ?? null, [])
  const title = t('sessionContext.title')
  return (
    <FocusScope scope="sessionContext" owner={sessionId} rootRef={rootRef} inert={!open} onEscape={onEscape} restingTarget={restingTarget}>
      {({ scopeProps }) => (
        <SideDrawer {...scopeProps} open={open} data-testid="session-context" aria-label={title}>
          <header className={s.head}>
            <h2 className={s.title}>{title}</h2>
            <IconButton icon={X} size="sm" label={t('common.close')} testId="session-context-close" onClick={() => closeSessionContext(sessionId)} />
          </header>
          <div className={s.body}>
            <Body sessionId={sessionId} slot={slot} t={t} />
          </div>
        </SideDrawer>
      )}
    </FocusScope>
  )
}

/** 登记表里那一行画的东西。这台后端答不出明细时什么都不画。 */
export function SessionContextDrawer({ sessionId }: { sessionId: string }) {
  const slot = useMemo(() => sessionContextBackend().context, [])
  return slot ? <Drawer sessionId={sessionId} slot={slot} /> : null
}
