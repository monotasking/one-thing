import { useEffect, useMemo, useRef, useState } from 'react'
import type { ACPAgentState } from '@shared/ipc/acp'
import { Button } from '../../ui/Button'
import { AsyncButton } from '../../ui/AsyncButton'
import { ButtonBase } from '../../ui/ButtonBase'
import { Dialog } from '../../ui/Dialog'
import { PathText } from '../../ui/PathText'
import { useRoving } from '../../ui/a11y/roving'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { acpAgentsQuery } from '../../data/acp-agents-source'
import {
  adoptPendingKey,
  adoptSessionMutation,
  importCandidatesOf,
  remoteSessionsFamily,
  remoteSessionsKey,
  remoteUpdatedAtMs,
  type AcpLifeFailCode,
  type AcpRemoteSession,
} from '../../data/acp-sessions-source'
import { useSessionsSource } from '../../data/sessions-source'
import { notify } from '../../services/notify'
import { useSessionTime } from '../../expose/components/session-time'
import { useExposeStore } from '../../expose/store'
import { ProviderGlyph } from '../../providers/components/ProviderGlyph'
import { agentNameOf, pickDirectoryFor, useAcpImport } from './import-hub'
import s from './AcpImportDialog.module.css'

export function AcpImportDialog() {
  const t = useT()
  const open = useAcpImport((st) => st.open)
  const step = useAcpImport((st) => st.step)
  const close = useAcpImport((st) => st.close)
  const roster = useQuery(acpAgentsQuery)
  const candidates = useMemo(() => importCandidatesOf(roster.data), [roster.data])
  const agent = step.kind === 'sessions' ? roster.data?.find((row) => row.config.id === step.agentId) : undefined
  const agentName = step.kind === 'sessions' ? (agent ? agentNameOf(agent) : step.agentId) : ''

  const title = step.kind === 'sessions' ? t('acpImport.titleAgent', { name: agentName }) : t('acpImport.title')

  const footer =
    step.kind === 'sessions' ? (
      <>
        {candidates.length > 1 && (
          <Button variant="outline" onClick={() => useAcpImport.getState().showAgents()} data-testid="acp-import-back">
            {t('acpImport.back')}
          </Button>
        )}
        {agent && (
          <Button variant="outline" onClick={() => pickDirectoryFor(agent)} data-testid="acp-import-change-dir">
            {t('acpImport.changeDir')}
          </Button>
        )}
        <Button onClick={close}>{t('common.cancel')}</Button>
      </>
    ) : (
      <Button onClick={close}>{t('common.cancel')}</Button>
    )

  return (
    <Dialog open={open} onClose={close} title={title} footer={footer}>
      {step.kind === 'agents' ? (
        <AgentStep t={t} candidates={candidates} />
      ) : (
        <SessionStep t={t} agentId={step.agentId} agentName={agentName} cwd={step.cwd} />
      )}
    </Dialog>
  )
}

function AgentStep({ t, candidates }: { t: TFn; candidates: readonly ACPAgentState[] }) {
  const listRef = useRef<HTMLUListElement>(null)
  useRoving(listRef, { active: candidates.length > 0 })
  if (candidates.length === 0) {
    return (
      <p className={s.note} data-testid="acp-import-no-agents">
        {t('acpImport.noAgents')}
      </p>
    )
  }
  return (
    <>
      <p className={s.lead}>{t('acpImport.pickAgent')}</p>
      <ul ref={listRef} className={s.list} aria-label={t('acpImport.pickAgent')} data-testid="acp-import-agents">
        {candidates.map((row) => (
          <li key={row.config.id} className={s.item}>
            <ButtonBase
              className={s.row}
              data-roving-item=""
              data-testid={`acp-import-agent-${row.config.id}`}
              onClick={() => pickDirectoryFor(row)}
            >
              <ProviderGlyph size="sm" familyId={row.manifest?.icon ?? row.config.id} label={agentNameOf(row)} />
              <span className={s.title}>{agentNameOf(row)}</span>
            </ButtonBase>
          </li>
        ))}
      </ul>
    </>
  )
}

const FAIL_KEY = {
  unsupported: 'acpImport.unsupported',
  unavailable: 'acpImport.unavailable',
  failed: 'acpImport.failed',
} as const satisfies Record<AcpLifeFailCode, string>

function failLine(t: TFn, code: AcpLifeFailCode, name: string, error: string): string {
  return t(FAIL_KEY[code] ?? 'acpImport.failed', { name, error })
}

function SessionStep({ t, agentId, agentName, cwd }: { t: TFn; agentId: string; agentName: string; cwd: string }) {
  const entry = remoteSessionsFamily.get(remoteSessionsKey(agentId, cwd))
  const snapshot = useQuery(entry)
  const [adoptError, setAdoptError] = useState<string | null>(null)
  const timeOf = useSessionTime()
  const listRef = useRef<HTMLUListElement>(null)
  const answer = snapshot.data
  const sessions = answer?.ok ? answer.sessions : []
  useRoving(listRef, { active: sessions.length > 0 })

  useEffect(() => {
    void entry.ensure()
    setAdoptError(null)
  }, [entry])

  const adopt = async (row: AcpRemoteSession) => {
    if (row.adoptedSessionId) {
      await openLocalSession(row.adoptedSessionId)
      return
    }
    if (adoptSessionMutation.get().pending) return
    setAdoptError(null)
    const result = await adoptSessionMutation.run({ agentId, acpSessionId: row.acpSessionId, cwd: row.cwd || cwd })
    if (!result) {
      setAdoptError(t('acpImport.adoptFailed', { error: adoptSessionMutation.get().error ?? '' }))
      return
    }
    if (!result.ok) {
      setAdoptError(failLine(t, result.code, agentName, result.error))
      return
    }
    const line = result.alreadyAdopted ? t('acpImport.alreadyDone') : t('acpImport.done', { n: result.imported })
    await openLocalSession(result.sessionId)
    notify({ level: 'success', source: 'acp.import', title: line })
  }

  let body
  if (answer === undefined) {
    body = snapshot.error ? (
      <div className={s.stateRow} data-testid="acp-import-error">
        <p className={s.note}>{t('acpImport.loadFailed')}</p>
        <AsyncButton size="sm" action={entry} pendingLabel={t('acpImport.loading')} onClick={() => void entry.refetch()}>
          {t('acpImport.retry')}
        </AsyncButton>
      </div>
    ) : (
      <p className={s.note} data-testid="acp-import-loading">
        {t('acpImport.loading')}
      </p>
    )
  } else if (!answer.ok) {
    body = (
      <p className={s.note} data-testid="acp-import-refused" data-code={answer.code}>
        {failLine(t, answer.code, agentName, answer.error)}
      </p>
    )
  } else if (sessions.length === 0) {
    body = (
      <p className={s.note} data-testid="acp-import-empty">
        {t('acpImport.empty', { name: agentName })}
      </p>
    )
  } else {
    body = (
      <ul ref={listRef} className={s.list} aria-label={t('acpImport.listLabel')} data-testid="acp-import-sessions">
        {sessions.map((row) => (
          <SessionRow
            key={row.acpSessionId}
            t={t}
            row={row}
            agentId={agentId}
            cwd={cwd}
            when={timeOf}
            onPick={() => void adopt(row)}
          />
        ))}
      </ul>
    )
  }

  return (
    <>
      <p className={s.lead} data-testid="acp-import-cwd">
        <PathText path={cwd} dir />
      </p>
      {body}
      {adoptError && (
        <p className={s.error} role="status" data-testid="acp-import-adopt-error">
          {adoptError}
        </p>
      )}
    </>
  )
}

function SessionRow({
  t,
  row,
  agentId,
  cwd,
  when,
  onPick,
}: {
  t: TFn
  row: AcpRemoteSession
  agentId: string
  cwd: string
  when: (ms: number) => string
  onPick: () => void
}) {
  const busy = useAsyncPending(adoptSessionMutation, adoptPendingKey(agentId, row.acpSessionId))
  const updated = remoteUpdatedAtMs(row.updatedAt)
  const adopted = Boolean(row.adoptedSessionId)
  return (
    <li className={s.item}>
      <ButtonBase
        className={s.row}
        data-roving-item=""
        data-testid={`acp-import-session-${row.acpSessionId}`}
        data-adopted={adopted ? 'true' : undefined}
        aria-busy={busy || undefined}
        onClick={onPick}
      >
        <span className={s.text}>
          <span className={s.title}>{row.title || t('acpImport.byId', { id: row.acpSessionId.slice(0, 8) })}</span>
          {row.cwd && row.cwd !== cwd && (
            <span className={s.meta}>
              <PathText path={row.cwd} dir />
            </span>
          )}
        </span>
        {updated !== undefined && <span className={s.time}>{when(updated)}</span>}
        {busy ? (
          <span className={s.tag}>{t('acpImport.adopting')}</span>
        ) : (
          adopted && <span className={s.tag}>{t('acpImport.adopted')}</span>
        )}
      </ButtonBase>
    </li>
  )
}

async function openLocalSession(sessionId: string): Promise<void> {
  useAcpImport.getState().close()
  await useSessionsSource.getState().refresh()
  useExposeStore.getState().enterSession(sessionId)
}
