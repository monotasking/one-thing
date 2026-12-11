import { useEffect, useMemo, useRef, useState } from 'react'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { IconButton } from '../../ui/IconButton'
import { Menu, MenuItem } from '../../ui/Menu'
import { Input } from '../../ui/Input'
import { PathText } from '../../ui/PathText'
import { Rail } from '../../ui/Rail'
import type { RailItem, RailSection } from '../../ui/Rail'
import { StatusDot } from '../../ui/StatusDot'
import type { StatusDotTone } from '../../ui/StatusDot'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { useConfirm } from '../../ui/Dialog'
import { ChevronDown, ChevronRight, Lock, X } from '../../components/icons'
import { ProviderGlyph } from '../../providers/components/ProviderGlyph'
import { createMutation, useAsyncPending, useMutation, useQuery } from '../../data/kernel'
import { useHomeDir } from '../../data/home-dir'
import {
  acpAgentsQuery,
  addAgentMutation,
  agentIdFromName,
  authenticateAgentMutation,
  argsFromLine,
  argsToLine,
  detectAgentsMutation,
  refreshRegistryMutation,
  removeAgentMutation,
  sourceOf,
  startAcpAgentsSource,
  updateAgentMutation,
  updatePendingKey,
} from '../../data/acp-agents-source'
import { backoffLatched, reconnectAgentMutation } from '../../data/acp-sessions-source'
import { runScriptInTerminal } from '../terminal/run-script'
import { revealTerminal } from '../terminal-launcher'
import { getLogger } from '../../services/log'
import { useT } from '../../i18n'
import type { MessageKey, TFn } from '../../i18n'
import type { ACPAgentConfig, ACPAgentState, ACPAuthenticateResponse, AcpAuthMethod } from '@shared/ipc/acp'
import shared from './Settings.module.css'
import s from './AgentsSettings.module.css'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/Empty'

const log = getLogger('settings.agents')


const NEW_AGENT = '\u0000new'

const SOURCE_ORDER = ['builtin', 'registry', 'user'] as const
const SOURCE_KEY: Record<(typeof SOURCE_ORDER)[number], MessageKey> = {
  builtin: 'agents.groupBuiltin',
  registry: 'agents.groupRegistry',
  user: 'agents.groupUser',
}

const SECRET_KEY_PATTERN = /KEY|TOKEN|SECRET|PASSWORD/i

const installAgentMutation = createMutation<string, void>('agents.install', {
  run: async (pkg) => {
    await runScriptInTerminal({ shell: 'bash', script: `npm i -g ${pkg}` })
  },
  onError: (error) => log.warn('install in terminal failed', { err: error.message }),
})

function nameOf(state: ACPAgentState): string {
  return state.config.name || state.manifest?.name || state.config.id
}

function installFactOf(t: TFn, state: ACPAgentState): string {
  const detect = state.detect
  if (!detect?.installed) return t('agents.notInstalled')
  if (detect.belowMin) return t('agents.belowMin', { version: detect.version ?? '' })
  return detect.version ? t('agents.installedVersion', { version: detect.version }) : t('agents.installed')
}

function installToneOf(state: ACPAgentState): StatusDotTone {
  if (!state.detect?.installed) return 'off'
  return state.detect.belowMin ? 'warn' : 'ok'
}

function processFactOf(t: TFn, state: ACPAgentState): string {
  switch (state.status) {
    case 'connected':
      return state.pid ? t('agents.processRunning', { pid: state.pid }) : t('agents.processRunningNoPid')
    case 'connecting':
      return t('agents.processConnecting')
    case 'error':
      return t('agents.processError', { error: state.error ?? '' })
    default:
      return t('agents.processIdle')
  }
}

function matches(state: ACPAgentState, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    nameOf(state).toLowerCase().includes(q) ||
    state.config.id.includes(q) ||
    (state.manifest?.vendor ?? '').toLowerCase().includes(q)
  )
}

export function AgentsSettings() {
  const t = useT()
  const { data, error } = useQuery(acpAgentsQuery)
  const detectSnap = useMutation(detectAgentsMutation)
  const registrySnap = useMutation(refreshRegistryMutation)
  const [picked, setPicked] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    void acpAgentsQuery.ensure()
    void startAcpAgentsSource()
    void detectAgentsMutation.run()
  }, [])

  const rows = useMemo(() => data ?? [], [data])
  const installedCount = rows.filter((row) => row.detect?.installed).length

  const sections = useMemo<RailSection[]>(
    () =>
      SOURCE_ORDER.map((source) => ({
        id: source,
        label: t(SOURCE_KEY[source]),
        items: rows
          .filter((row) => sourceOf(row) === source && matches(row, query))
          .map((row): RailItem => {
            const facts = [installFactOf(t, row)]
            if (!row.config.enabled) facts.push(t('agents.disabled'))
            const detail = facts.join(' · ')
            const label = nameOf(row)
            return {
              id: row.config.id,
              label,
              detail,
              detailBad: row.status === 'error',
              spoken: `${label} · ${detail}`,
              glyph: (className) => (
                <ProviderGlyph
                  className={className}
                  familyId={row.manifest?.icon ?? row.config.id}
                  label={label}
                  custom={sourceOf(row) === 'user'}
                />
              ),
              status: (
                <span className={s.dots}>
                  <StatusDot tone={installToneOf(row)} />
                  
                  <StatusDot tone={loginToneOf(row)} />
                </span>
              ),
            }
          }),
      })),
    [rows, query, t],
  )

  const selectedId =
    picked === NEW_AGENT || (picked !== null && rows.some((row) => row.config.id === picked))
      ? picked
      : (rows[0]?.config.id ?? null)
  const selected = rows.find((row) => row.config.id === selectedId)

  if (data === undefined) {
    return (
      <div className={s.panel} data-testid="agents-panel">
        {error === undefined ? (
          <p className={s.state}>{t('agents.loading')}</p>
        ) : (
          <div className={s.state}>
            <span>{t('agents.loadFailed')}</span>
            <Button onClick={() => void acpAgentsQuery.refetch()}>{t('agents.retry')}</Button>
          </div>
        )}
      </div>
    )
  }

  const actionError = detectSnap.error ?? registrySnap.error
  const checkedAt = Math.max(0, ...rows.map((row) => row.detect?.checkedAt ?? 0))

  return (
    <div className={s.panel} data-testid="agents-panel">
      <Rail
        title={t('agents.railTitle')}
        aside={t('agents.railCount', { count: installedCount })}
        sections={sections}
        emptyText={rows.length === 0 ? t('agents.emptyTitle') : t('agents.railEmpty')}
        selectedId={selectedId}
        onSelect={setPicked}
        search={{
          value: query,
          onChange: setQuery,
          placeholder: t('agents.search'),
          expandLabel: t('agents.railExpand'),
          collapseLabel: t('agents.railCollapse'),
        }}
        add={{ label: t('agents.addCustom'), onClick: () => setPicked(NEW_AGENT) }}
        testIdPrefix="agent"
      />
      <div className={s.detail}>
        <div className={s.toolbar}>
          <span className={`${s.toolbarNote} ${actionError ? s.toolbarNoteBad : ''}`}>
            {actionError
              ? t('agents.actionFailed', { error: actionError })
              : checkedAt > 0
                ? t('agents.checkedAt', {
                    time: new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                  })
                : ''}
          </span>
          <AsyncButton
            size="sm"
            action={detectAgentsMutation}
            pendingLabel={t('agents.detecting')}
            disabled={registrySnap.pending}
            onClick={() => void detectAgentsMutation.run()}
            data-testid="agents-detect"
          >
            {t('agents.detect')}
          </AsyncButton>
          <AsyncButton variant="ghost"
            size="sm"
            action={refreshRegistryMutation}
            pendingLabel={t('agents.refreshing')}
            disabled={detectSnap.pending}
            onClick={() => void refreshRegistryMutation.run()}
            data-testid="agents-refresh-registry"
          >
            {t('agents.refreshRegistry')}
          </AsyncButton>
        </div>
        {selectedId === NEW_AGENT ? (
          <AddAgentForm
            t={t}
            taken={rows.map((row) => row.config.id)}
            onDone={(id) => setPicked(id)}
            onCancel={() => setPicked(null)}
          />
        ) : selected ? (
          <AgentDetail key={selected.config.id} t={t} state={selected} rows={rows} onPick={setPicked} />
        ) : rows.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('agents.emptyTitle')}</EmptyTitle>
              <EmptyDescription>{t('agents.emptyHint')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <p className={s.state}>{t('agents.pickOne')}</p>
        )}
      </div>
    </div>
  )
}

function AgentDetail({
  t,
  state,
  rows,
  onPick,
}: {
  t: TFn
  state: ACPAgentState
  rows: readonly ACPAgentState[]
  onPick: (id: string | null) => void
}) {
  const id = state.config.id
  const source = sourceOf(state)
  const manifest = state.manifest
  const enabling = useAsyncPending(updateAgentMutation, updatePendingKey(id, 'enabled'))
  const confirm = useConfirm()
  const detect = state.detect

  const remove = async () => {
    const ok = await confirm({
      title: t('agents.removeConfirmTitle', { name: nameOf(state) }),
      description: t('agents.removeConfirmBody'),
      confirmLabel: t('agents.remove'),
    })
    if (!ok) return
    onPick(null)
    await removeAgentMutation.run(id)
  }

  return (
    <div className={shared.form} data-testid={`agent-detail-${id}`}>
      <div className={s.head}>
        <ProviderGlyph size="md" familyId={manifest?.icon ?? id} label={nameOf(state)} custom={source === 'user'} />
        <div className={s.headText}>
          <div className={s.headLine}>
            <h3 className={s.name}>{nameOf(state)}</h3>
            <span className={s.tag} data-testid="agent-source">
              {t(SOURCE_KEY[source])}
            </span>
            {manifest?.experimental && <span className={s.tag}>{t('agents.experimental')}</span>}
          </div>
          {manifest?.description && <p className={s.desc}>{manifest.description}</p>}
        </div>
      </div>

      <section className={shared.section}>
        <div className={shared.settingRow}>
          <span className={shared.settingRowLabel}>{t('agents.labelInstall')}</span>
          <span className={s.value} data-testid="agent-install-state" data-installed={detect?.installed ? 'true' : 'false'}>
            {detect?.installed && detect.path ? (
              <Tooltip content={t('agents.pathTip', { path: detect.path })}>
                <span className={s.valueText}>{installFactOf(t, state)}</span>
              </Tooltip>
            ) : (
              <span className={s.valueText}>{installFactOf(t, state)}</span>
            )}
            {!detect?.installed && manifest?.install?.npm && (
              <AsyncButton
                size="sm"
                action={installAgentMutation}
                pendingLabel={t('agents.installing')}
                onClick={() => void installAgentMutation.run(manifest.install!.npm!)}
                data-testid="agent-install"
              >
                {t('agents.install')}
              </AsyncButton>
            )}
          </span>
        </div>
        {!detect?.installed && manifest?.install?.npm && (
          <p className={shared.settingRowNote}>{t('agents.installNote', { command: `npm i -g ${manifest.install.npm}` })}</p>
        )}
        {!detect?.installed && !manifest?.install?.npm && manifest?.install?.hint && (
          <p className={shared.settingRowNote}>{t('agents.installHint', { hint: manifest.install.hint })}</p>
        )}
        <ProcessRow t={t} state={state} />
        <div className={shared.settingRow}>
          <span className={shared.settingRowLabel}>{t('agents.enable')}</span>
          <Switch
            checked={state.config.enabled}
            disabled={enabling}
            label={t('agents.enable')}
            onChange={(enabled) => void updateAgentMutation.run({ state, patch: { enabled } })}
          />
        </div>
        <p className={shared.settingRowNote}>{t('agents.enableHint')}</p>
      </section>

      <LoginSection t={t} state={state} />
      
      <PermissionSection t={t} state={state} />
      

      <AdvancedSection t={t} state={state} />

      <section className={shared.section}>
        {source === 'user' ? (
          <div className={s.actions}>
            <Button variant="ghost" onClick={() => void remove()} data-testid="agent-remove">
              {t('agents.remove')}
            </Button>
          </div>
        ) : (
          <DuplicateRow t={t} state={state} rows={rows} onPick={onPick} />
        )}
      </section>
    </div>
  )
}


function ProcessRow({ t, state }: { t: TFn; state: ACPAgentState }) {
  const id = state.config.id
  const latched = backoffLatched(state)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    if (!latched) setFailure(null)
  }, [latched])

  const reconnect = async () => {
    setFailure(null)
    const answer = await reconnectAgentMutation.run(id)
    if (!answer) setFailure(t('agents.reconnectFailed', { error: reconnectAgentMutation.get().error ?? '' }))
    else if (!answer.ok) setFailure(t('agents.reconnectFailed', { error: answer.error }))
  }

  return (
    <>
      <div className={shared.settingRow}>
        <span className={shared.settingRowLabel}>{t('agents.labelProcess')}</span>
        <span className={s.value} data-testid="agent-process" data-backoff-latched={latched ? 'true' : 'false'}>
          <span className={`${s.valueText} ${latched || state.status === 'error' ? s.valueBad : ''}`}>
            {latched ? t('agents.processGaveUp') : processFactOf(t, state)}
          </span>
          {latched && (
            <AsyncButton variant="ghost"
              size="sm"
              action={reconnectAgentMutation}
              pendingKey={id}
              pendingLabel={t('agents.reconnecting')}
              onClick={() => void reconnect()}
              data-testid="agent-reconnect"
            >
              {t('agents.reconnect')}
            </AsyncButton>
          )}
        </span>
      </div>
      {latched && state.error && <p className={shared.settingRowNote}>{t('agents.gaveUpLast', { error: state.error })}</p>}
      {failure && (
        <p className={shared.settingRowNote} role="status" data-testid="agent-reconnect-failed">
          {failure}
        </p>
      )}
    </>
  )
}


function loginToneOf(state: ACPAgentState): StatusDotTone {
  const auth = state.auth
  if (!auth) return 'idle'
  if (auth.required) return 'warn'
  return auth.methods.length > 0 ? 'ok' : 'idle'
}

function loginFactOf(t: TFn, state: ACPAgentState): string {
  const auth = state.auth
  if (!auth) return t('agents.loginUnknown')
  if (auth.required) {
    return auth.label ? t('agents.loginRequiredSaid', { said: auth.label }) : t('agents.loginRequired')
  }
  return auth.methods.length > 0 ? t('agents.loginOk') : t('agents.loginNotNeeded')
}

const LOGIN_ERROR_KEY: Record<Extract<ACPAuthenticateResponse, { ok: false }>['code'], MessageKey> = {
  unavailable: 'agents.loginErrUnavailable',
  'no-terminal': 'agents.loginErrNoTerminal',
  'unknown-agent': 'agents.loginErrUnknownAgent',
  'unknown-method': 'agents.loginErrUnknownMethod',
  failed: 'agents.loginErrFailed',
}

type LoginOutcome =
  | { kind: 'terminal' }
  | { kind: 'done' }
  | { kind: 'failed'; text: string }

function LoginSection({ t, state }: { t: TFn; state: ACPAgentState }) {
  const id = state.config.id
  const methods = state.auth?.methods ?? []
  const [outcome, setOutcome] = useState<LoginOutcome | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement | null>(null)

  const login = async (method: AcpAuthMethod) => {
    setMenuOpen(false)
    setOutcome(null)
    const answer = await authenticateAgentMutation.run({ agentId: id, methodId: method.id })
    if (!answer) {
      setOutcome({ kind: 'failed', text: t('agents.loginErrFailed') })
      return
    }
    if (!answer.ok) {
      setOutcome({ kind: 'failed', text: t(LOGIN_ERROR_KEY[answer.code] ?? 'agents.loginErrFailed') })
      log.info('agent login refused', { agentId: id, methodId: method.id, code: answer.code, err: answer.error })
      return
    }
    if (answer.terminalId) {
      revealTerminal(answer.terminalId)
      setOutcome({ kind: 'terminal' })
      return
    }
    setOutcome({ kind: 'done' })
  }

  return (
    <section className={shared.section} data-testid="agent-login">
      <h4 className={shared.sectionTitle}>{t('agents.sectionLogin')}</h4>
      <div className={shared.settingRow}>
        <span className={shared.settingRowLabel}>{t('agents.labelLogin')}</span>
        <span className={s.value}>
          <span
            className={`${s.valueText} ${state.auth?.required ? s.valueBad : ''}`}
            data-testid="agent-login-state"
            data-login-required={state.auth?.required ? 'true' : 'false'}
          >
            {loginFactOf(t, state)}
          </span>
          {methods.length > 0 && (
            <span ref={anchor}>
              <AsyncButton
                size="sm"
                action={authenticateAgentMutation}
                pendingKey={id}
                pendingLabel={t('agents.loggingIn')}
                aria-haspopup={methods.length > 1 ? 'menu' : undefined}
                aria-expanded={methods.length > 1 ? menuOpen : undefined}
                onClick={() => (methods.length === 1 ? void login(methods[0]) : setMenuOpen((on) => !on))}
                data-testid="agent-login-button"
              >
                {t('agents.login')}
              </AsyncButton>
            </span>
          )}
        </span>
      </div>
      {menuOpen && (
        <Menu
          x={0}
          y={0}
          anchor={() => anchor.current?.getBoundingClientRect() ?? null}
          anchorPlace="below-end"
          label={t('agents.loginMenu')}
          onClose={() => setMenuOpen(false)}
        >
          {methods.map((method) => (
            <MenuItem key={method.id} onClick={() => void login(method)}>
              {method.name}
            </MenuItem>
          ))}
        </Menu>
      )}
      {outcome && (
        <p
          className={`${shared.settingRowNote} ${outcome.kind === 'failed' ? s.valueBad : ''}`}
          data-testid="agent-login-outcome"
          data-outcome={outcome.kind}
          role="status"
        >
          {outcome.kind === 'terminal'
            ? t('agents.loginInTerminal')
            : outcome.kind === 'done'
              ? t('agents.loginDone')
              : outcome.text}
        </p>
      )}
    </section>
  )
}


function PermissionSection({ t, state }: { t: TFn; state: ACPAgentState }) {
  const id = state.config.id
  const saving = useAsyncPending(updateAgentMutation, updatePendingKey(id, 'unattended'))
  const allow = state.config.unattended === 'allow'
  return (
    <section className={shared.section} data-testid="agent-permissions">
      <h4 className={shared.sectionTitle}>{t('agents.sectionPermission')}</h4>
      <div className={shared.settingRow}>
        <span className={shared.settingRowLabel}>{t('agents.unattended')}</span>
        <Switch
          checked={allow}
          disabled={saving}
          label={t('agents.unattended')}
          onChange={(next) =>
            void updateAgentMutation.run({ state, patch: { unattended: next ? 'allow' : 'reject' } })
          }
        />
      </div>
      <p className={shared.settingRowNote}>{t('agents.unattendedHint')}</p>
      <div className={s.actions}>
        
        <Button variant="ghost"
          onClick={() => void import('./store').then((m) => m.openSettingsPage('permissions'))}
          data-testid="agent-view-grants"
        >
          {t('agents.viewGrants')}
        </Button>
      </div>
    </section>
  )
}

interface AdvancedDraft {
  command: string
  args: string
  env: Array<{ key: string; value: string }>
  promptTimeout: string
  idleTimeout: string
  connectTimeout: string
}

function secondsOf(ms: number | undefined): string {
  return ms === undefined ? '' : String(Math.round(ms / 1000))
}

function msOf(seconds: string): number | undefined {
  const n = Number(seconds.trim())
  return seconds.trim() === '' || !Number.isFinite(n) || n <= 0 ? undefined : Math.round(n * 1000)
}

function draftOf(config: ACPAgentConfig): AdvancedDraft {
  return {
    command: config.command ?? '',
    args: argsToLine(config.args),
    env: Object.entries(config.env ?? {}).map(([key, value]) => ({ key, value })),
    promptTimeout: secondsOf(config.promptTimeoutMs),
    idleTimeout: secondsOf(config.idleTimeoutMs),
    connectTimeout: secondsOf(config.connectTimeoutMs),
  }
}

function patchOf(draft: AdvancedDraft): Partial<ACPAgentConfig> {
  const env: Record<string, string> = {}
  for (const row of draft.env) if (row.key.trim()) env[row.key.trim()] = row.value
  return {
    command: draft.command.trim(),
    args: argsFromLine(draft.args),
    env,
    promptTimeoutMs: msOf(draft.promptTimeout),
    idleTimeoutMs: msOf(draft.idleTimeout),
    connectTimeoutMs: msOf(draft.connectTimeout),
  }
}

function AdvancedSection({ t, state }: { t: TFn; state: ACPAgentState }) {
  const home = useHomeDir()
  const source = sourceOf(state)
  const pristine = useMemo(() => draftOf(state.config), [state.config])
  const [draft, setDraft] = useState<AdvancedDraft | null>(null)
  const [open, setOpen] = useState(false)
  const current = draft ?? pristine
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(pristine)
  const commandMissing = source === 'user' && current.command.trim() === ''
  const edit = (patch: Partial<AdvancedDraft>) => setDraft({ ...current, ...patch })
  const setEnv = (index: number, patch: Partial<{ key: string; value: string }>) =>
    edit({ env: current.env.map((row, i) => (i === index ? { ...row, ...patch } : row)) })

  const save = async () => {
    await updateAgentMutation.run({ state, patch: patchOf(current) })
    if (!updateAgentMutation.get().error) setDraft(null)
  }

  return (
    <section className={shared.section}>
      
      <Fold open={open} onOpenChange={setOpen}>
        <FoldTrigger className={s.foldHead} data-testid="agent-advanced">
          {open ? <ChevronDown className={s.foldIcon} aria-hidden="true" /> : <ChevronRight className={s.foldIcon} aria-hidden="true" />}
          <span className={s.foldLabel}>{t('agents.advanced')}</span>
        </FoldTrigger>
        <FoldBody className={s.advanced}>
          <p className={shared.sectionNote}>{t('agents.advancedHint')}</p>
          <Field label={t('agents.command')} size="sm" error={commandMissing ? t('agents.commandRequired') : undefined}>
            <Input
              size="sm"
              value={current.command}
              onValueChange={(command) => edit({ command })}
              invalid={commandMissing}
              placeholder={state.manifest?.launch?.command}
            />
          </Field>
          <Field label={t('agents.args')} size="sm" hint={t('agents.argsHint')}>
            <Input size="sm" value={current.args} onValueChange={(args) => edit({ args })} />
          </Field>

          <div className={s.group}>
            <span className={shared.settingRowLabel}>{t('agents.env')}</span>
            {current.env.map((row, index) => (
              <div key={index} className={s.envRow}>
                <Input
                  size="sm"
                  value={row.key}
                  onValueChange={(key) => setEnv(index, { key })}
                  placeholder={t('agents.envKey')}
                  aria-label={t('agents.envKey')}
                />
                <Input
                  size="sm"
                  value={row.value}
                  onValueChange={(value) => setEnv(index, { value })}
                  placeholder={t('agents.envValue')}
                  aria-label={t('agents.envValue')}
                />
                
                <span className={s.lockSlot}>
                  {SECRET_KEY_PATTERN.test(row.key) && (
                    <Tooltip content={t('agents.envSecret')}>
                      <span className={s.lock} role="img" aria-label={t('agents.envSecret')} data-testid="agent-env-secret">
                        <Lock className={s.lockIcon} aria-hidden="true" />
                      </span>
                    </Tooltip>
                  )}
                </span>
                <IconButton
                  icon={X}
                  label={t('agents.envRemove')}
                  onClick={() => edit({ env: current.env.filter((_, i) => i !== index) })}
                />
              </div>
            ))}
            <div className={s.actions}>
              <Button variant="secondary" size="sm" onClick={() => edit({ env: [...current.env, { key: '', value: '' }] })}>
                {t('agents.envAdd')}
              </Button>
            </div>
          </div>

          <div className={s.group}>
            <span className={shared.settingRowLabel}>{t('agents.timeouts')}</span>
            <div className={s.timeouts}>
              <Field label={t('agents.promptTimeout')} size="sm">
                <Input
                  size="sm"
                  inputMode="numeric"
                  value={current.promptTimeout}
                  onValueChange={(promptTimeout) => edit({ promptTimeout })}
                  placeholder={t('agents.timeoutDefault')}
                />
              </Field>
              <Field label={t('agents.idleTimeout')} size="sm">
                <Input
                  size="sm"
                  inputMode="numeric"
                  value={current.idleTimeout}
                  onValueChange={(idleTimeout) => edit({ idleTimeout })}
                  placeholder={t('agents.timeoutDefault')}
                />
              </Field>
              <Field label={t('agents.connectTimeout')} size="sm">
                <Input
                  size="sm"
                  inputMode="numeric"
                  value={current.connectTimeout}
                  onValueChange={(connectTimeout) => edit({ connectTimeout })}
                  placeholder={t('agents.timeoutDefault')}
                />
              </Field>
            </div>
          </div>

          
          {(state.manifest?.configPaths?.length ?? 0) > 0 && (
            <div className={s.group}>
              <span className={shared.settingRowLabel}>{t('agents.configPaths')}</span>
              {state.manifest!.configPaths!.map((path) => (
                <span key={path} className={s.path} data-testid="agent-config-path">
                  <PathText path={path} home={home} dir />
                </span>
              ))}
              <p className={shared.sectionNote}>{t('agents.configPathsHint')}</p>
            </div>
          )}

          <div className={s.actions}>
            <AsyncButton
              size="sm"
              variant="primary"
              action={updateAgentMutation}
              pendingKey={updatePendingKey(state.config.id, 'advanced')}
              pendingLabel={t('agents.saving')}
              disabled={!dirty || commandMissing}
              onClick={() => void save()}
              data-testid="agent-advanced-save"
            >
              {t('agents.save')}
            </AsyncButton>
            <Button size="sm" disabled={!dirty} onClick={() => setDraft(null)}>
              {t('agents.revert')}
            </Button>
          </div>
        </FoldBody>
      </Fold>
    </section>
  )
}

function DuplicateRow({
  t,
  state,
  rows,
  onPick,
}: {
  t: TFn
  state: ACPAgentState
  rows: readonly ACPAgentState[]
  onPick: (id: string | null) => void
}) {
  const [name, setName] = useState<string | null>(null)
  const adding = useAsyncPending(addAgentMutation)

  if (name === null) {
    return (
      <div className={s.actions}>
        <Button onClick={() => setName(t('agents.duplicateDefault', { name: nameOf(state) }))} data-testid="agent-duplicate">
          {t('agents.duplicate')}
        </Button>
      </div>
    )
  }

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    const id = agentIdFromName(
      trimmed,
      rows.map((row) => row.config.id),
    )
    await addAgentMutation.run({ id, name: trimmed, basedOn: state.config.id } as ACPAgentConfig)
    if (!addAgentMutation.get().error) onPick(id)
  }

  return (
    <div className={s.inlineForm}>
      <Field label={t('agents.duplicateName')} size="sm">
        <Input size="sm" value={name} onValueChange={setName} />
      </Field>
      <div className={s.actions}>
        <AsyncButton
          size="sm"
          variant="primary"
          action={addAgentMutation}
          pendingLabel={t('agents.adding')}
          disabled={adding || !name.trim()}
          onClick={() => void submit()}
        >
          {t('agents.duplicateConfirm')}
        </AsyncButton>
        <Button size="sm" onClick={() => setName(null)}>
          {t('agents.cancel')}
        </Button>
      </div>
    </div>
  )
}

function AddAgentForm({
  t,
  taken,
  onDone,
  onCancel,
}: {
  t: TFn
  taken: readonly string[]
  onDone: (id: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [tried, setTried] = useState(false)
  const missing = command.trim() === ''

  const submit = async () => {
    setTried(true)
    if (missing) return
    const label = name.trim() || command.trim()
    const id = agentIdFromName(label, taken)
    await addAgentMutation.run({
      id,
      name: label,
      enabled: true,
      command: command.trim(),
      args: argsFromLine(args),
    })
    if (!addAgentMutation.get().error) onDone(id)
  }

  return (
    <div className={shared.form} data-testid="agent-add-form">
      <section className={shared.section}>
        <h3 className={shared.sectionTitle}>{t('agents.addCustom')}</h3>
        <p className={shared.sectionNote}>{t('agents.addHint')}</p>
        <Field label={t('agents.name')} size="sm">
          <Input size="sm" value={name} onValueChange={setName} placeholder={t('agents.namePlaceholder')} />
        </Field>
        <Field label={t('agents.command')} size="sm" error={tried && missing ? t('agents.commandRequired') : undefined}>
          <Input size="sm" value={command} onValueChange={setCommand} invalid={tried && missing} placeholder="my-agent" />
        </Field>
        <Field label={t('agents.args')} size="sm" hint={t('agents.argsHint')}>
          <Input size="sm" value={args} onValueChange={setArgs} placeholder="--acp" />
        </Field>
        <div className={s.actions}>
          <AsyncButton
            size="sm"
            variant="primary"
            action={addAgentMutation}
            pendingLabel={t('agents.adding')}
            onClick={() => void submit()}
            data-testid="agent-add-submit"
          >
            {t('agents.add')}
          </AsyncButton>
          <Button size="sm" onClick={onCancel}>
            {t('agents.cancel')}
          </Button>
        </div>
      </section>
    </div>
  )
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    installAgentMutation.reset()
  })
}
