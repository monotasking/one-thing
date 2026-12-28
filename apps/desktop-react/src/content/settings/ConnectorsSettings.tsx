import { useEffect, useState, type ComponentProps } from 'react'
import { LogOut, Pencil, Plus, RotateCw, Trash2, Activity, Link, MessageCircleQuestion, Terminal } from '../../components/icons'
import { AlertDialog } from '../../ui/AlertDialog'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field, useFieldControlProps } from '../../ui/Field'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { MenuItem, MenuSeparator } from '../../ui/Menu'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { Switch } from '../../ui/Switch'
import { useAsyncPending, useMutation, useQuery } from '../../data/kernel'
import {
  connectorDraftValidation,
  connectorsBackend,
  connectorsQuery,
  connectorsStillSettling,
  draftFromRow,
  emptyConnectorDraft,
  logoutConnectorMutation,
  reconnectConnectorMutation,
  removeConnectorMutation,
  saveConnectorMutation,
  setConnectorAskMutation,
  setConnectorEnabledMutation,
  type ConnectorDraft,
  type ConnectorRow,
} from '../../data/mcp-connectors-source'
import { canRunClientActions, openExternalViaHost } from '../../platform/host'
import { useT, type MessageKey } from '../../i18n'
import { LoadFailed } from './LoadFailed'
import { MoreMenu } from './MoreMenu'
import { DetailHead, Roster, RosterInitial, type RosterTone } from './Roster'
import { SettingsBlock } from './SettingsPage'
import { useSettingsNav } from './store'
import s from './SettingsLayout.module.css'
import type { MCPTransportType } from '@shared/mcp/types'

const SETTLE_POLL_MS = 2000

export function ConnectorsSettings() {
  const t = useT()
  const backend = connectorsBackend()
  const { data: rows, phase, error, inflight } = useQuery(connectorsQuery)
  const setView = useSettingsNav((st) => st.setView)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<ConnectorDraft | null>(null)
  const [doomed, setDoomed] = useState<ConnectorRow | null>(null)
  const settling = connectorsStillSettling(rows)
  const current = rows?.find((row) => row.id === selectedId) ?? rows?.[0] ?? null

  useEffect(() => { void connectorsQuery.ensure() }, [])
  useEffect(() => {
    if (!settling) return
    const timer = setInterval(() => { void connectorsQuery.refetch() }, SETTLE_POLL_MS)
    return () => clearInterval(timer)
  }, [settling])

  const add = () => setEditing(emptyConnectorDraft())

  return (
    <>
      <Roster
        testId="connectors-list"
        title={t('settings.pageConnectors')}
        action={<IconButton icon={Plus} size="md" label={t('connectors.add')} disabled={!rows} onClick={add} testId="connectors-add" />}
        sections={[
          {
            id: 'all',
            items: (rows ?? []).map((row) => ({
              id: row.id,
              name: row.name,
              lead: <RosterInitial name={row.name} />,
              off: !row.enabled,
              ...rosterStatusOf(row, t),
              data: { 'data-testid': 'connector-row', 'data-connector-id': row.id, 'data-connector-status': row.status },
            })),
          },
        ]}
        selectedId={current?.id ?? null}
        onSelect={setSelectedId}
        empty={
          <>
            {phase === 'initial' && !error ? <p className={s.blank} role="status">{t('connectors.loading')}</p> : null}
            {error ? (
              <LoadFailed
                title={t('connectors.loadFailed')}
                error={error}
                retryLabel={t('connectors.retry')}
                busy={inflight}
                onRetry={() => { void connectorsQuery.refetch() }}
              />
            ) : null}
            {rows?.length === 0 ? (
              <div className={s.blank}>
                {t('connectors.empty')}
                <Button onClick={add}>{t('connectors.add')}</Button>
              </div>
            ) : null}
          </>
        }
      >
        {current ? <ConnectorDetail row={current} onEdit={() => setEditing(draftFromRow(current))} onRemove={() => setDoomed(current)} /> : null}
      </Roster>

      <ConnectorDialog draft={editing} onClose={() => setEditing(null)} />

      <AlertDialog
        open={doomed !== null}
        onClose={() => setDoomed(null)}
        title={t('connectors.removeConfirmTitle', { name: doomed?.name ?? '' })}
        description={t(backend.logout ? 'connectors.removeConfirmBody' : 'connectors.removeConfirmBodyPlain')}
        footer={
          <>
            <Button variant="outline" size="md" onClick={() => setDoomed(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              size="md"
              data-testid="connectors-remove-confirm"
              onClick={() => {
                if (doomed) void removeConnectorMutation.run(doomed.id)
                setDoomed(null)
                setView('page')
              }}
            >
              {t('connectors.remove')}
            </Button>
          </>
        }
      />
    </>
  )
}

const needsLogin = (row: ConnectorRow): boolean => row.enabled && row.oauth?.status === 'required'

function statusKeyOf(row: ConnectorRow): MessageKey {
  if (!row.enabled) return 'connectors.statusDisabled'
  if (needsLogin(row)) return 'connectors.loginHint'
  switch (row.status) {
    case 'connected': return 'connectors.statusConnected'
    case 'connecting': return 'connectors.statusConnecting'
    case 'error': return 'connectors.statusError'
    default: return 'connectors.statusDisconnected'
  }
}

function toneOf(row: ConnectorRow): RosterTone | undefined {
  if (!row.enabled) return undefined
  if (needsLogin(row)) return 'warn'
  return row.status === 'error' ? 'danger' : undefined
}

function rosterStatusOf(row: ConnectorRow, t: ReturnType<typeof useT>): { status?: string; tone?: RosterTone } {
  if (row.enabled && row.status === 'connected' && !needsLogin(row)) return {}
  const tone = toneOf(row)
  return { status: t(statusKeyOf(row)), ...(tone ? { tone } : {}) }
}

function statusClassOf(row: ConnectorRow): string {
  const tone = toneOf(row)
  if (tone) return s[tone]!
  return row.enabled && row.status === 'connected' ? s.ok! : s.value!
}

const TRANSPORT_KEYS: Record<MCPTransportType, MessageKey> = {
  stdio: 'connectors.transportStdio',
  http: 'connectors.transportHttp',
  sse: 'connectors.transportSse',
}

type AskChoice = 'ask' | 'auto'

function ConnectorDetail({ row, onEdit, onRemove }: { row: ConnectorRow; onEdit: () => void; onRemove: () => void }) {
  const t = useT()
  const toggling = useAsyncPending(setConnectorEnabledMutation, row.id)
  const asking = useAsyncPending(setConnectorAskMutation, row.id)
  const removing = useAsyncPending(removeConnectorMutation, row.id)
  const commandLine = row.url ? '' : draftFromRow(row).commandLine
  const worthSaying = row.enabled && (needsLogin(row) || !!row.error || row.status !== 'connected')
  const authorizationUrl = needsLogin(row) ? row.oauth?.authorizationUrl : undefined

  return (
    <>
      <DetailHead lead={<RosterInitial name={row.name} size="lg" />} title={row.name}>
        <MoreMenu label={t('settings.moreOf', { name: row.name })} disabled={removing} testId="connector-more">
          {(close) => (
            <>
              <MenuItem icon={Pencil} testId="connector-edit" onClick={() => (close(), onEdit())}>{t('connectors.editMenu')}</MenuItem>
              {row.enabled ? (
                <MenuItem icon={RotateCw} onClick={() => (close(), void reconnectConnectorMutation.run(row.id))}>{t('connectors.reconnect')}</MenuItem>
              ) : null}
              {row.oauth?.status === 'authorized' ? (
                <MenuItem icon={LogOut} onClick={() => (close(), void logoutConnectorMutation.run(row.id))}>{t('connectors.logout')}</MenuItem>
              ) : null}
              <MenuSeparator />
              <MenuItem icon={Trash2} danger testId="connector-remove" onClick={() => (close(), onRemove())}>{t('connectors.removeMenu')}</MenuItem>
            </>
          )}
        </MoreMenu>
        <Switch
          label={t('connectors.enable', { name: row.name })}
          checked={row.enabled}
          disabled={toggling || removing}
          onChange={(enabled) => { void setConnectorEnabledMutation.run({ id: row.id, enabled }) }}
        />
      </DetailHead>

      <RowGroup>
        {worthSaying ? <Row
          icon={Activity}
          label={t('connectors.status')}
          note={
            row.enabled && row.error ? row.error
              : authorizationUrl && !canRunClientActions() ? t('connectors.loginUrlNote', { url: authorizationUrl }) : null
          }
          {...(row.enabled && row.error ? { noteTone: 'danger' as const } : {})}
        >
          <span className={statusClassOf(row)}>{t(statusKeyOf(row))}</span>
          {authorizationUrl && canRunClientActions() ? (
            <Button variant="primary" onClick={() => { void openExternalViaHost(authorizationUrl) }}>{t('connectors.login')}</Button>
          ) : null}
          {row.enabled && row.error && !authorizationUrl ? (
            <AsyncButton
              action={reconnectConnectorMutation}
              pendingLabel={t('connectors.statusConnecting')}
              onClick={() => { void reconnectConnectorMutation.run(row.id) }}
            >
              {t('connectors.reconnect')}
            </AsyncButton>
          ) : null}
        </Row> : null}
        {row.ask !== undefined ? (
          <Row icon={MessageCircleQuestion} label={t('connectors.beforeCall')} wrap>
            <Segmented<AskChoice>
              label={t('connectors.beforeCall')}
              value={row.ask ? 'ask' : 'auto'}
              disabled={asking || removing}
              options={[
                { value: 'ask', label: t('connectors.askChoice') },
                { value: 'auto', label: t('connectors.autoChoice') },
              ]}
              onChange={(choice) => { void setConnectorAskMutation.run({ id: row.id, ask: choice === 'ask' }) }}
            />
          </Row>
        ) : null}
        {row.url || commandLine ? (
          <Row icon={row.url ? Link : Terminal} label={t(row.url ? 'connectors.url' : 'connectors.command')} wrap>
            <span className={`${s.mono} ${s.value}`}>{row.url ?? commandLine}</span>
          </Row>
        ) : null}
      </RowGroup>

      {row.tools.length > 0 ? (
        <SettingsBlock title={t('connectors.toolsTitle')} testId="connector-tools">
          <RowGroup>
            <div className={`${s.tokens} ${s.tokensBox}`}>
              {row.tools.map((tool) => <span key={tool} className={s.token}>{tool}</span>)}
            </div>
          </RowGroup>
        </SettingsBlock>
      ) : null}
    </>
  )
}

function FieldInput(props: ComponentProps<typeof Input>) {
  const field = useFieldControlProps()
  return <Input {...field} {...props} />
}

function ConnectorDialog({ draft, onClose }: { draft: ConnectorDraft | null; onClose: () => void }) {
  const t = useT()
  const transports = connectorsBackend().transports
  const [form, setForm] = useState<ConnectorDraft | null>(draft)
  const saving = useMutation(saveConnectorMutation)
  useEffect(() => { setForm(draft) }, [draft])

  const open = draft !== null
  const current = form ?? draft
  const invalid = current ? connectorDraftValidation(current) : undefined
  const editingExisting = Boolean(current?.id)
  const patch = (next: Partial<ConnectorDraft>) => setForm((prev) => ({ ...(prev ?? emptyConnectorDraft()), ...next }))

  const submit = async () => {
    if (!current || invalid) return
    const ok = await saveConnectorMutation.run(current)
    if (ok === undefined && saveConnectorMutation.get().error) return
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(editingExisting ? 'connectors.dialogEditTitle' : 'connectors.dialogAddTitle')}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <AsyncButton variant="primary"
            action={saveConnectorMutation}
            pendingLabel={t('connectors.saving')}
            disabled={!current || !!invalid}
            onClick={() => { void submit() }}
            data-testid="connectors-save"
          >
            {t('connectors.save')}
          </AsyncButton>
        </>
      }
    >
      {current ? (
        <div className={s.form} data-testid="connectors-form">
          <Field label={t('connectors.name')}>
            <FieldInput value={current.name} autoComplete="off" spellCheck={false} onValueChange={(name) => patch({ name })} />
          </Field>
          <Field label={t('connectors.transport')}>
            <Segmented<MCPTransportType>
              label={t('connectors.transport')}
              value={current.transport}
              options={transports.map((value) => ({ value, label: t(TRANSPORT_KEYS[value]) }))}
              onChange={(transport) => patch({ transport })}
            />
          </Field>
          {current.transport === 'stdio' ? (
            <>
              <Field
                label={t('connectors.commandLine')}
                {...(editingExisting && !current.commandLine ? { hint: t('connectors.keepHint') } : {})}
              >
                <FieldInput
                  value={current.commandLine}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="npx -y some-mcp@latest"
                  onValueChange={(commandLine) => patch({ commandLine })}
                />
              </Field>
              <Field label={t('connectors.cwd')} {...(editingExisting ? { hint: t('connectors.keepHint') } : {})}>
                <FieldInput value={current.cwd} autoComplete="off" spellCheck={false} placeholder={t('connectors.optional')} onValueChange={(cwd) => patch({ cwd })} />
              </Field>
              <Field label={t('connectors.env')} {...(editingExisting ? { hint: t('connectors.keepHint') } : {})}>
                <FieldInput value={current.env} autoComplete="off" spellCheck={false} placeholder="API_KEY=…; OTHER=…" onValueChange={(env) => patch({ env })} />
              </Field>
            </>
          ) : (
            <Field label={t('connectors.url')}>
              <FieldInput value={current.url} autoComplete="off" spellCheck={false} placeholder="https://" onValueChange={(url) => patch({ url })} />
            </Field>
          )}
          <div className={s.quiet} role={saving.error ? 'alert' : 'status'} aria-live="polite">
            {saving.error ? `${t('connectors.saveFailed')} · ${saving.error}` : invalid ? t(invalid) : ''}
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
