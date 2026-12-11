import { useEffect, useState, type ComponentProps } from 'react'
import { CircleAlert, Pencil, Trash2 } from '../../components/icons'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field, useFieldControlProps } from '../../ui/Field'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemMedia, ItemTitle } from '../../ui/Item'
import { Segmented } from '../../ui/Segmented'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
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
import { useT, type MessageKey, type TFn } from '../../i18n'
import { Section } from './Section'
import s from './ConnectorsSettings.module.css'
import type { MCPTransportType } from '@shared/mcp/types'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/Alert'
import { AlertDialog } from '../../ui/AlertDialog'

export function ConnectorsSettings() {
  const t = useT()
  const backend = connectorsBackend()
  const { data: rows, phase, error, inflight } = useQuery(connectorsQuery)
  const [editing, setEditing] = useState<ConnectorDraft | null>(null)
  const [doomed, setDoomed] = useState<ConnectorRow | null>(null)
  const settling = connectorsStillSettling(rows)

  useEffect(() => { void connectorsQuery.ensure() }, [])
  useEffect(() => {
    if (!settling) return
    const timer = setInterval(() => { void connectorsQuery.refetch() }, SETTLE_POLL_MS)
    return () => clearInterval(timer)
  }, [settling])

  return (
    <Section titleKey="settings.sectionConnectors" help={t(backend.knownServers ? 'connectors.intro' : 'connectors.introPlain')}>

      {phase === 'initial' && !error ? (
        <div className={s.feedback} role="status">{t('connectors.loading')}</div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{t('connectors.loadFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <AlertAction>
            <Button size="xs" disabled={inflight} onClick={() => { void connectorsQuery.refetch() }}>{t('connectors.retry')}</Button>
          </AlertAction>
        </Alert>
      ) : null}

      {rows && rows.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyTitle>{t('connectors.empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : null}
      {rows && rows.length > 0 ? (
        <ItemGroup data-testid="connectors-list">
          {rows.map((row) => (
            <ConnectorRowView
              key={row.id}
              row={row}
              onEdit={() => setEditing(draftFromRow(row))}
              onRemove={() => setDoomed(row)}
            />
          ))}
        </ItemGroup>
      ) : null}

      <div className={s.actions}>
        <Button variant="secondary" disabled={!rows} onClick={() => setEditing(emptyConnectorDraft())} data-testid="connectors-add">
          {t('connectors.add')}
        </Button>
      </div>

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
              }}
            >
              {t('connectors.remove')}
            </Button>
          </>
        }
      />
    </Section>
  )
}

const SETTLE_POLL_MS = 2000

function toneOf(row: ConnectorRow): StatusDotTone {
  if (!row.enabled) return 'off'
  switch (row.status) {
    case 'connected': return 'ok'
    case 'connecting': return 'info'
    case 'error': return 'bad'
    default: return 'idle'
  }
}

function statusKeyOf(row: ConnectorRow): MessageKey {
  if (!row.enabled) return 'connectors.statusDisabled'
  switch (row.status) {
    case 'connected': return 'connectors.statusConnected'
    case 'connecting': return 'connectors.statusConnecting'
    case 'error': return 'connectors.statusError'
    default: return 'connectors.statusDisconnected'
  }
}

const TRANSPORT_KEYS: Record<MCPTransportType, MessageKey> = {
  stdio: 'connectors.transportStdio',
  http: 'connectors.transportHttp',
  sse: 'connectors.transportSse',
}

function summaryOf(row: ConnectorRow, t: TFn): string {
  const parts = [row.url ?? t(TRANSPORT_KEYS[row.transport])]
  if (row.status === 'connected') parts.push(t('connectors.tools', { count: row.toolCount }))
  parts.push(t(statusKeyOf(row)))
  return parts.join(' · ')
}

function ConnectorRowView({ row, onEdit, onRemove }: { row: ConnectorRow; onEdit: () => void; onRemove: () => void }) {
  const t = useT()
  const toggling = useAsyncPending(setConnectorEnabledMutation, row.id)
  const asking = useAsyncPending(setConnectorAskMutation, row.id)
  const removing = useAsyncPending(removeConnectorMutation, row.id)
  const needsLogin = row.enabled && row.oauth?.status === 'required'

  return (
    <Item variant="outline" size="sm" data-testid="connector-row" data-connector-id={row.id} data-connector-status={row.status}>
      <ItemMedia variant="icon">
        <StatusDot tone={toneOf(row)} size="sm" label={t(statusKeyOf(row))} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{row.name}</ItemTitle>
        <ItemDescription>{summaryOf(row, t)}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Switch
          label={t('connectors.enable', { name: row.name })}
          checked={row.enabled}
          disabled={toggling || removing}
          onChange={(enabled) => { void setConnectorEnabledMutation.run({ id: row.id, enabled }) }}
        />
        <IconButton icon={Pencil} size="xs" label={t('connectors.edit')} disabled={removing} onClick={onEdit} testId="connector-edit" />
        <IconButton icon={Trash2} size="xs" tone="danger" label={t('connectors.remove')} disabled={removing} onClick={onRemove} testId="connector-remove" />
      </ItemActions>

      {row.ask !== undefined ? (
        <ItemFooter>
          <span className={s.optionLabel}>{t('connectors.askFirst')}</span>
          <Switch
            label={t('connectors.askFirstOf', { name: row.name })}
            checked={row.ask}
            disabled={asking || removing}
            onChange={(ask) => { void setConnectorAskMutation.run({ id: row.id, ask }) }}
          />
        </ItemFooter>
      ) : null}

      {row.error && row.enabled ? (
        <ItemFooter className={s.feedback} role="alert">
          {row.error}
          <AsyncButton
            action={reconnectConnectorMutation}
            pendingLabel={t('connectors.statusConnecting')}
            onClick={() => { void reconnectConnectorMutation.run(row.id) }}
          >
            {t('connectors.reconnect')}
          </AsyncButton>
        </ItemFooter>
      ) : null}

      {needsLogin ? (
        <ItemFooter className={s.feedback} role="status">
          {t('connectors.loginHint')}
          {row.oauth?.authorizationUrl ? (
            canRunClientActions() ? (
              <Button onClick={() => { void openExternalViaHost(row.oauth!.authorizationUrl!) }}>{t('connectors.login')}</Button>
            ) : (
              <span className={s.url}>{t('connectors.loginUrlNote', { url: row.oauth.authorizationUrl })}</span>
            )
          ) : null}
        </ItemFooter>
      ) : null}

      {row.oauth?.status === 'authorized' ? (
        <ItemFooter className={s.feedback}>
          <AsyncButton
            action={logoutConnectorMutation}
            pendingLabel={t('connectors.logout')}
            onClick={() => { void logoutConnectorMutation.run(row.id) }}
          >
            {t('connectors.logout')}
          </AsyncButton>
        </ItemFooter>
      ) : null}
    </Item>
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
          <div className={s.feedback} role={saving.error ? 'alert' : 'status'} aria-live="polite">
            {saving.error ? `${t('connectors.saveFailed')} · ${saving.error}` : invalid ? t(invalid) : ''}
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
