import { useEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { useStore } from 'zustand'
import { ArrowDown, ArrowUp, KeyRound, Pencil, Plus, Power, Trash2, Wallet } from '../../components/icons'
import { MoreMenu } from '../../content/settings/MoreMenu'
import { SettingsBlock } from '../../content/settings/SettingsPage'
import s from '../../content/settings/SettingsLayout.module.css'
import { useAsyncPending, useQuery } from '../../data/kernel'
import type { ProviderSettingsBackend, ServiceProvider } from '../../data/provider-settings'
import { useT, type TFn } from '../../i18n'
import { Button } from '../../ui/Button'
import { Dialog, useConfirm } from '../../ui/Dialog'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { MenuItem, MenuSeparator } from '../../ui/Menu'
import { Row, RowGroup } from '../../ui/RowGroup'
import { SecretInput } from '../../ui/SecretInput'
import { balanceTextOf, servicePoolOf } from '../model-services'
import { failureFact, type PoolRow } from '../projection'

type KeyEdit = { readonly kind: 'add' } | { readonly kind: 'secret' | 'label'; readonly row: PoolRow }

export function ServiceKeys({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
  const t = useT()
  const credentials = useQuery(backend.credentials.get(spaceId)).data
  const error = useStore(backend.live).poolErrors[member.id]
  const pool = useMemo(() => servicePoolOf(member, credentials ?? []), [member, credentials])
  const busy = useAsyncPending(backend.keyWrites, backend.poolKey(member.id))
  const [edit, setEdit] = useState<KeyEdit | null>(null)
  const add = () => setEdit({ kind: 'add' })
  return (
    <SettingsBlock
      title={t('modelServices.keysTitle')}
      {...(pool.rows.length > 1 ? { help: t('modelServices.keysHelp') } : {})}
      testId={`service-keys-${member.id}`}
      {...(pool.rows.length > 0
        ? { actions: <Button variant="ghost" disabled={busy} data-testid="service-key-add" onClick={add}><Plus aria-hidden="true" />{t('modelServices.keyAdd')}</Button> }
        : {})}
    >
      <RowGroup role="list" aria-label={t('modelServices.keysTitle')}>
        {pool.rows.length === 0 ? (
          <Row role="listitem" label={t('modelServices.keysNone')}>
            <Button variant="primary" disabled={busy} data-testid="service-key-add" onClick={add}>{t('modelServices.keyAdd')}</Button>
          </Row>
        ) : null}
        {pool.rows.map((row, index) => (
          <KeyRow
            key={row.id}
            backend={backend}
            spaceId={spaceId}
            member={member}
            row={row}
            busy={busy}
            first={index === 0}
            last={index === pool.rows.length - 1}
            onEdit={(kind) => setEdit({ kind, row })}
          />
        ))}
      </RowGroup>
      {error && edit === null ? <p className={`${s.quiet} ${s.danger}`} role="alert">{error}</p> : null}
      <KeyDialog backend={backend} spaceId={spaceId} member={member} edit={edit} onClose={() => setEdit(null)} />
    </SettingsBlock>
  )
}

function KeyRow({
  backend,
  spaceId,
  member,
  row,
  busy,
  first,
  last,
  onEdit,
}: {
  backend: ProviderSettingsBackend
  spaceId: string
  member: ServiceProvider
  row: PoolRow
  busy: boolean
  first: boolean
  last: boolean
  onEdit: (kind: 'secret' | 'label') => void
}) {
  const t = useT()
  const confirm = useConfirm()
  const balance = useStore(backend.live).balances[row.id]
  const writing = useAsyncPending(backend.keyWrites, backend.rowKey(row.id))
  const tail = row.preview ?? ''
  const remove = async () => {
    if (await confirm({ title: t('modelServices.keyRemoveTitle', { tail }), description: t('modelServices.keyRemoveBody'), confirmLabel: t('providers.keyDelete') })) {
      void backend.removeCredential(spaceId, member.id, row.id)
    }
  }
  return (
    <Row
      role="listitem"
      data-testid={`pool-row-${row.id}`}
      data-disabled={row.disabled ? 'true' : undefined}
      data-in-use={row.inUse ? 'true' : undefined}
      label={<><span className={s.mono}>{tail}</span>{row.label ? <span className={s.value}> {row.label}</span> : null}</>}
      note={balanceTextOf(t, balance)}
    >
      <KeyState t={t} row={row} />
      <MoreMenu label={t('settings.moreOf', { name: tail })} disabled={busy || writing || balance?.state === 'checking'} testId={`pool-row-menu-${row.id}`}>
        {(close) => (
          <>
            <MenuItem icon={KeyRound} onClick={() => (close(), onEdit('secret'))}>{t('providers.keyMenuReplace')}</MenuItem>
            <MenuItem icon={Pencil} onClick={() => (close(), onEdit('label'))}>{t('modelServices.keyRename')}</MenuItem>
            {member.balance ? (
              <MenuItem icon={Wallet} testId={`pool-row-balance-${row.id}`} onClick={() => (close(), void backend.checkBalance(spaceId, row.id))}>{t('modelServices.keyCheckBalance')}</MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuItem icon={ArrowUp} disabled={first} onClick={() => (close(), void backend.moveKey(spaceId, member.id, row.id, -1))}>{t('providers.keyMoveUp')}</MenuItem>
            <MenuItem icon={ArrowDown} disabled={last} onClick={() => (close(), void backend.moveKey(spaceId, member.id, row.id, 1))}>{t('providers.keyMoveDown')}</MenuItem>
            <MenuSeparator />
            <MenuItem icon={Power} testId={`pool-row-toggle-${row.id}`} onClick={() => (close(), void backend.setDisabled(spaceId, member.id, row.id, !row.disabled))}>
              {t(row.disabled ? 'modelServices.keyEnable' : 'modelServices.keyDisable')}
            </MenuItem>
            <MenuItem icon={Trash2} danger testId={`pool-row-delete-${row.id}`} onClick={() => (close(), void remove())}>{t('providers.keyMenuDelete')}</MenuItem>
          </>
        )}
      </MoreMenu>
    </Row>
  )
}

function KeyState({ t, row }: { t: TFn; row: PoolRow }) {
  const failure = row.failure ? failureFact(row.failure) : null
  return (
    <>
      {failure ? (
        <span className={s.warn} data-testid={`pool-row-failure-${row.id}`}>{t(failure.when.key, { ...failure.when.vars, reason: t(failure.reason) })}</span>
      ) : null}
      {row.disabled ? <span className={s.value}>{t('modelServices.keyDisabled')}</span> : null}
      {row.inUse ? <span className={s.value} data-testid="pool-row-in-use">{t('modelServices.keyInUse')}</span> : null}
    </>
  )
}

function SecretField(props: Omit<ComponentProps<typeof SecretInput>, 'revealLabel' | 'hideLabel'>) {
  const t = useT()
  return <SecretInput {...useFieldControlProps()} {...props} revealLabel={t('providers.keyReveal')} hideLabel={t('providers.keyHide')} />
}

function TextField(props: ComponentProps<typeof Input>) {
  return <Input {...useFieldControlProps()} {...props} />
}

function KeyDialog({
  backend,
  spaceId,
  member,
  edit,
  onClose,
}: {
  backend: ProviderSettingsBackend
  spaceId: string
  member: ServiceProvider
  edit: KeyEdit | null
  onClose: () => void
}) {
  const t = useT()
  const formRef = useRef<HTMLDivElement>(null)
  const [secret, setSecret] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setSecret('')
    setLabel(edit && edit.kind !== 'add' ? edit.row.label : '')
    setError(undefined)
  }, [edit])

  const wantsSecret = edit?.kind !== 'label'
  const ready = !saving && (!wantsSecret || secret.trim() !== '')
  const submit = async () => {
    if (!edit || !ready) return
    setSaving(true)
    if (edit.kind === 'add') await backend.addKey(spaceId, member.id, secret, label.trim())
    else if (edit.kind === 'secret') await backend.updateKey(spaceId, member.id, edit.row.id, { secret })
    else await backend.updateKey(spaceId, member.id, edit.row.id, { label: label.trim() })
    setSaving(false)
    const failed = backend.live.getState().poolErrors[member.id]
    setError(failed)
    if (failed === undefined) onClose()
  }
  const submitOnEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit()
  }
  const title =
    edit?.kind === 'secret' ? t('modelServices.keyReplaceTitle', { tail: edit.row.preview ?? '' })
      : edit?.kind === 'label' ? t('modelServices.keyRenameTitle', { tail: edit.row.preview ?? '' })
        : t('modelServices.keyAddTitle', { name: member.name })
  return (
    <Dialog
      open={edit !== null}
      onClose={onClose}
      title={title}
      restingTarget={() => formRef.current?.querySelector('input') ?? null}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!ready} data-testid="service-key-save" onClick={() => void submit()}>
            {saving ? t('common.saving') : t(edit?.kind === 'add' ? 'providers.keyAddSubmit' : 'providers.keySave')}
          </Button>
        </>
      }
    >
      <div ref={formRef} className={s.form} data-testid="service-key-form">
        {wantsSecret ? (
          <Field label={t('providers.keySection')} {...(error ? { error } : {})}>
            <SecretField value={secret} onValueChange={setSecret} onKeyDown={submitOnEnter} disabled={saving} placeholder={t('providers.keyEmpty')} autoComplete="off" spellCheck={false} />
          </Field>
        ) : null}
        {edit?.kind === 'secret' ? null : (
          <Field label={t('modelServices.keyNote')} {...(error && !wantsSecret ? { error } : {})}>
            <TextField value={label} onValueChange={setLabel} onKeyDown={submitOnEnter} disabled={saving} placeholder={t('modelServices.keyNoteOptional')} autoComplete="off" />
          </Field>
        )}
      </div>
    </Dialog>
  )
}
