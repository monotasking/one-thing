import { useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { GripVertical, Plus, X } from '../../components/icons'
import { SettingsBlock } from '../../content/settings/SettingsPage'
import { useAsyncPending, useQuery } from '../../data/kernel'
import type { ProviderSettingsBackend, ServiceProvider } from '../../data/provider-settings'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { useConfirm } from '../../ui/Dialog'
import { IconButton } from '../../ui/IconButton'
import { useInlineEdit } from '../../ui/inline-edit'
import { Input } from '../../ui/Input'
import { useListReorder, type ListReorderHandleProps } from '../../ui/list-reorder'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Tooltip } from '../../ui/Tooltip'
import { keyStatusOf, servicePoolOf } from '../model-services'
import type { PoolRow } from '../projection'
import { KeyField } from './KeyField'
import s from './ServiceDetail.module.css'

const NOTE_FITS = 6

const tailOf = (row: PoolRow | undefined): string => (row?.preview ?? '').replace(/^•+/, '')

interface MemberProps {
  backend: ProviderSettingsBackend
  spaceId: string
  member: ServiceProvider
}

export function ServiceKeys({ backend, spaceId, member, children }: MemberProps & { children?: ReactNode }) {
  const t = useT()
  const credentials = useQuery(backend.credentials.get(spaceId)).data
  const error = useStore(backend.live, (live) => live.poolErrors[member.id])
  const { rows } = useMemo(() => servicePoolOf(member, credentials ?? []), [member, credentials])
  const saving = useAsyncPending(backend.keyWrites, backend.poolKey(member.id))
  const [adding, setAdding] = useState(false)
  const known = credentials !== undefined
  const empty = rows.length === 0
  const optional = known && empty && member.configured === true
  const tailById = (id: string) => tailOf(rows.find((row) => row.id === id))
  const reorder = useListReorder({
    ids: rows.map((row) => row.id),
    onMove: (id, to) => void backend.moveKey(spaceId, member.id, id, to),
    labels: {
      handle: (_index, id) => t('modelServices.keyMove', { tail: tailById(id) }),
      moved: (_from, to, id) => t('modelServices.keyMoved', { tail: tailById(id), at: to + 1 }),
    },
  })
  const add = async (secret: string) => {
    const saved = await backend.addKey(spaceId, member.id, secret, '')
    if (saved) setAdding(false)
    return saved
  }
  return (
    <SettingsBlock
      title={t('modelServices.connection')}
      testId={`service-connection-${member.id}`}
      {...(empty ? {} : { actions: <Button variant="ghost" data-testid="service-key-add" onClick={() => setAdding(true)}><Plus aria-hidden="true" />{t('modelServices.keyAdd')}</Button> })}
    >
      <RowGroup layout="form" className={s.connection}>
        {empty ? null : (
          <div role="list" aria-label={t('modelServices.key')} {...reorder.listProps}>
            {rows.map((row, index) => (
              <KeyRow
                key={row.id}
                backend={backend}
                spaceId={spaceId}
                member={member}
                row={row}
                first={index === 0}
                item={reorder.itemProps(row.id)}
                {...(rows.length > 1 ? { handle: reorder.handleProps(row.id, index) } : {})}
              />
            ))}
          </div>
        )}
        {!known ? (
          <Row label={t('modelServices.key')}><span className={s.hint}>{t('providers.factUnknown')}</span></Row>
        ) : empty || adding ? (
          <Row label={empty ? t('modelServices.key') : ''}>
            <KeyField
              label={t('modelServices.keyPaste')}
              rest={t(optional ? 'modelServices.keyNoteOptional' : 'modelServices.keyPaste')}
              atRest={optional ? 'hint' : 'ask'}
              saving={saving}
              autoFocus={adding}
              testId="service-key-new"
              onSave={add}
              onCancel={() => setAdding(false)}
            />
          </Row>
        ) : null}
        {error ? <p className={s.error} role="alert">{error}</p> : null}
        {children}
      </RowGroup>
    </SettingsBlock>
  )
}

function KeyRow({
  backend,
  spaceId,
  member,
  row,
  first,
  item,
  handle,
}: MemberProps & { row: PoolRow; first: boolean; item: Readonly<Record<'data-list-reorder-item', string>>; handle?: ListReorderHandleProps }) {
  const t = useT()
  const confirm = useConfirm()
  const balance = useStore(backend.live, (live) => live.balances[row.id])
  const saving = useAsyncPending(backend.keyWrites, backend.rowKey(row.id))
  const tail = tailOf(row)
  const status = keyStatusOf(t, row, balance)
  const label = t('modelServices.keyFor', { tail })
  const remove = async () => {
    if (await confirm({ title: t('modelServices.keyRemoveTitle', { tail }), description: t('modelServices.keyRemoveBody'), confirmLabel: t('providers.keyDelete') })) void backend.removeCredential(spaceId, member.id, row.id)
  }
  return (
    <Row
      role="listitem"
      className={s.keyRow}
      data-testid={`pool-row-${row.id}`}
      data-in-use={row.inUse ? 'true' : undefined}
      data-disabled={row.disabled ? 'true' : undefined}
      label={first ? t('modelServices.key') : ''}
    >
      <div className={s.keyLine} {...item}>
        {handle ? <span className={s.handle}><IconButton size="xs" icon={GripVertical} testId={`pool-row-handle-${row.id}`} {...handle} /></span> : null}
        <KeyField
          label={status ? `${label} ${status.word}` : label}
          tail={tail}
          atRest={status ? 'dim' : 'value'}
          saving={saving}
          testId={`pool-row-field-${row.id}`}
          onReveal={() => backend.revealKey(spaceId, member.id, row.id)}
          onSave={(secret) => backend.updateKey(spaceId, member.id, row.id, { secret })}
        />
        <KeyNote key={row.label} name={row.label} label={t('modelServices.keyNoteFor', { tail })} testId={`pool-row-note-${row.id}`} onSave={(next) => void backend.updateKey(spaceId, member.id, row.id, { label: next })} />
        {status ? <Tooltip content={status.detail}><span className={s.status} data-testid={`pool-row-status-${row.id}`}>{status.word}</span></Tooltip> : null}
        <span className={s.remove}><IconButton size="sm" icon={X} label={t('modelServices.keyRemove', { tail })} disabled={saving} testId={`pool-row-remove-${row.id}`} onClick={() => void remove()} /></span>
      </div>
    </Row>
  )
}

function KeyNote({ name, label, testId, onSave }: { name: string; label: string; testId: string; onSave: (next: string) => void }) {
  const t = useT()
  const [draft, setDraft] = useState(name)
  const dropped = useRef(false)
  const box = useRef<HTMLSpanElement>(null)
  const leave = () => box.current?.querySelector('input')?.blur()
  const edit = useInlineEdit({
    onCommit: leave,
    onCancel: () => {
      dropped.current = true
      leave()
    },
  })
  const settle = (event: FocusEvent<HTMLElement>) => {
    edit.onBlur?.(event)
    if (dropped.current) setDraft(name)
    else if (draft.trim() !== name) onSave(draft.trim())
    dropped.current = false
  }
  const field = (
    <span ref={box} className={s.noteBox} data-empty={draft ? undefined : ''}>
      <Input
        size="sm"
        variant="inline"
        className={s.nameField}
        value={draft}
        onValueChange={setDraft}
        placeholder={t('modelServices.keyNoteAdd')}
        aria-label={label}
        autoComplete="off"
        data-testid={testId}
        {...edit}
        onBlur={settle}
      />
    </span>
  )
  return [...name].length > NOTE_FITS ? <Tooltip content={name}>{field}</Tooltip> : field
}
