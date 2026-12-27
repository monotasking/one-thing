import { useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, Trash2, X } from '../../components/icons'
import { LoadFailed } from '../../content/settings/LoadFailed'
import { MoreMenu } from '../../content/settings/MoreMenu'
import { DetailHead, Roster, type RosterItem } from '../../content/settings/Roster'
import shared from '../../content/settings/SettingsLayout.module.css'
import { useSettingsNav } from '../../content/settings/store'
import { useCredentialsLocked } from '../../data/credentials-lock-source'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { providerSettingsBackend } from '../../data/provider-settings'
import type { ProviderSettingsBackend, ServiceCredential, ServiceProvider } from '../../data/provider-settings'
import { useT, type TFn } from '../../i18n'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { useFrozenFlags } from '../../ui/list-placement'
import { MenuItem, MenuSeparator } from '../../ui/Menu'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import {
  enabledFirst,
  familyConfiguredOf,
  familyCustomOf,
  familyEnabledOf,
  familyListedOf,
  familyProblemOf,
  memberConnected,
  memberLabelFact,
  modelListNoteOf,
  serviceFamiliesOf,
} from '../model-services'
import type { ServiceFamily } from '../model-services'
import { PROVIDER_MODEL_NOTES } from '../provider-model-notes'
import { DEFAULT_CUSTOM_DIALECT, type CustomProviderForm } from '../store'
import type { Fact } from '../types'
import { AddProviderDialog } from './AddProviderDialog'
import { CustomProviderDialog } from './CustomProviderDialog'
import s from './ModelServicesPanel.module.css'
import { ProviderGlyph } from './ProviderGlyph'
import { ProviderRowMenu } from './ProviderRowMenu'
import { ProviderSettingsPanel } from './ProviderSettingsPanel'
import { ServiceAccounts } from './ServiceAccounts'
import { ServiceAddress } from './ServiceAddress'
import { ServiceKeys } from './ServiceKeys'
import { ServiceModelList } from './ServiceModelList'

export function ModelServicesPage() {
  const backend = providerSettingsBackend()
  if (backend) return <ModelServicesPanel backend={backend} />
  return <ProviderSettingsPanel />
}

const NO_CREDENTIALS: readonly never[] = []

const factText = (t: TFn, fact: Fact): string => t(fact.key, fact.vars)

function rosterItemOf(t: TFn, family: ServiceFamily, credentials: readonly ServiceCredential[], known: boolean): RosterItem {
  const base = {
    id: family.id,
    name: family.name,
    lead: <ProviderGlyph familyId={family.id} label={family.name} custom={familyCustomOf(family)} />,
    data: { 'data-testid': `provider-row-${family.id}` },
  }
  if (!familyEnabledOf(family)) return { ...base, off: true, status: t('extensions.off') }
  const problem = familyProblemOf(family, credentials, known)
  return problem ? { ...base, status: factText(t, problem), tone: 'warn' } : base
}

export function ModelServicesPanel({ backend }: { backend: ProviderSettingsBackend }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()

  useEffect(() => {
    backend.start()
  }, [backend])
  useEffect(() => {
    void backend.catalog.get(spaceId).ensure()
    void backend.credentials.get(spaceId).ensure()
  }, [backend, spaceId])

  const catalog = useQuery(backend.catalog.get(spaceId))
  const credentialsQuery = useQuery(backend.credentials.get(spaceId))
  const credentials = credentialsQuery.data ?? NO_CREDENTIALS
  const credentialsLocked = useCredentialsLocked()
  const known = credentialsQuery.data !== undefined && !credentialsLocked

  const listed = useMemo(() => serviceFamiliesOf(catalog.data?.providers ?? []), [catalog.data])
  const settled = catalog.data !== undefined && (credentialsQuery.data !== undefined || Boolean(credentialsQuery.error) || credentialsLocked)
  const opened = `${spaceId}:${settled}:${known}`
  const enabledAtOpen = useFrozenFlags(listed, (one) => one.id, familyEnabledOf, opened)
  const [adding, setAdding] = useState(false)
  const families = enabledFirst(listed.filter((one) => familyListedOf(one, credentials)), enabledAtOpen)
  const hasKey = (one: ServiceFamily): boolean => known && familyConfiguredOf(one, credentials)
  const unlisted = listed.filter((one) => !familyListedOf(one, credentials))
  const addable = [...unlisted.filter(hasKey), ...unlisted.filter((one) => !hasKey(one))]
  const setView = useSettingsNav((st) => st.setView)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pickedMember, setPickedMember] = useState<Record<string, string>>({})
  const [rowMenu, setRowMenu] = useState<{ familyId: string; x: number; y: number } | null>(null)
  const [endpointDialog, setEndpointDialog] = useState<{ open: boolean; editingId?: string }>({ open: false })
  const family = families.find((one) => one.id === selectedId) ?? families[0]
  const member: ServiceProvider | undefined = family
    ? family.members.find((one) => one.id === pickedMember[family.id]) ?? family.members[0]
    : undefined

  const enabledPending = useAsyncPending(backend.providerWrites, family ? backend.familyKey(family.id) : 'family:')
  const menuFamily = rowMenu ? families.find((one) => one.id === rowMenu.familyId) : undefined
  const editing = endpointDialog.editingId ? families.flatMap((one) => one.members).find((one) => one.id === endpointDialog.editingId) : undefined
  const editingForm = useMemo(() => (editing ? endpointFormOf(editing) : undefined), [editing])
  const toggleFamily = (target: typeof family): void => {
    if (target) void backend.setFamilyEnabled(spaceId, target.id, target.members.map((one) => one.id), !familyEnabledOf(target))
  }

  const removeFamily = (target: ServiceFamily): void => {
    void backend.removeFamily(spaceId, target.id, target.members.map((one) => one.id))
    setView('page')
  }

  const removeEndpoint = (target: ServiceFamily): void => {
    const [endpoint] = target.members
    if (!endpoint) return
    void backend.removeEndpoint(spaceId, endpoint.id)
    setView('page')
  }

  const addFamily = (target: ServiceFamily): void => {
    setAdding(false)
    setSelectedId(target.id)
    setView('detail')
    if (catalog.data?.toggles) void backend.setFamilyEnabled(spaceId, target.id, target.members.map((one) => one.id), true)
  }

  const loading = (catalog.phase === 'initial' && !catalog.error) || (catalog.data !== undefined && !settled)
  const ready = catalog.data !== undefined && settled ? catalog.data : undefined
  const canAdd = ready !== undefined && (ready.customEndpoints || addable.length > 0)
  const openAdd = () => setAdding(true)

  return (
    <div className={s.host} data-testid="providers-panel" data-backend-shape={ready ? 'services' : undefined}>
      <Roster
        testId="provider-rail"
        title={t('item.providers')}
        action={canAdd ? <IconButton icon={Plus} size="md" label={t('modelServices.addTitle')} testId="provider-add-custom" onClick={openAdd} /> : null}
        sections={[{ id: 'all', items: ready ? families.map((one) => rosterItemOf(t, one, credentials, known)) : [] }]}
        selectedId={family?.id ?? null}
        onSelect={setSelectedId}
        {...(ready && (ready.toggles || ready.customEndpoints) ? { onItemMenu: (familyId: string, x: number, y: number) => setRowMenu({ familyId, x, y }) } : {})}
        empty={
          <>
            {loading ? <p className={shared.blank} role="status">{t('providers.loading')}</p> : null}
            {catalog.error && !catalog.data ? (
              <LoadFailed title={t('providers.loadFailed')} error={catalog.error} retryLabel={t('providers.retry')} busy={catalog.inflight} onRetry={() => void backend.catalog.get(spaceId).refetch()} />
            ) : null}
            {ready && families.length === 0 ? (
              <div className={shared.blank}>
                {t('modelServices.railNone')}
                {canAdd ? <Button onClick={openAdd}>{t('modelServices.addTitle')}</Button> : null}
              </div>
            ) : null}
          </>
        }
      >
        {ready && family && member ? (
          <>
            <DetailHead lead={<ProviderGlyph familyId={family.id} label={family.name} custom={familyCustomOf(family)} size="md" />} title={family.name}>
              {ready.toggles || familyCustomOf(family) ? (
                <MoreMenu label={t('settings.moreOf', { name: family.name })} testId="provider-more">
                  {(close) =>
                    familyCustomOf(family) ? (
                      <>
                        <MenuItem icon={Pencil} testId="provider-edit" onClick={() => (close(), setEndpointDialog({ open: true, editingId: member.id }))}>{t('modelServices.endpointEditMenu')}</MenuItem>
                        <MenuSeparator />
                        <MenuItem icon={Trash2} danger testId="provider-delete" confirmLabel={t('modelServices.endpointDeleteConfirm')} onClick={() => (close(), removeEndpoint(family))}>{t('providers.keyMenuDelete')}</MenuItem>
                      </>
                    ) : (
                      <MenuItem icon={X} testId="provider-remove" onClick={() => (close(), removeFamily(family))}>{t('modelServices.removeFromList')}</MenuItem>
                    )
                  }
                </MoreMenu>
              ) : null}
              {ready.toggles ? (
                <Switch label={t('modelServices.enableInSpaceFor', { name: family.name })} checked={familyEnabledOf(family)} disabled={enabledPending} onChange={() => toggleFamily(family)} />
              ) : null}
            </DetailHead>
            {family.members.length > 1 ? (
              <Segmented
                label={t('providers.modeLabel')}
                value={member.id}
                options={family.members.map((one) => ({ value: one.id, label: factText(t, memberLabelFact(one)) }))}
                onChange={(providerId) => setPickedMember((prev) => ({ ...prev, [family.id]: providerId }))}
                data-testid="provider-mode"
              />
            ) : null}
            {member.kind === 'subscription' ? (
              <ServiceAccounts key={member.id} backend={backend} spaceId={spaceId} member={member} />
            ) : (
              <ServiceKeys key={member.id} backend={backend} spaceId={spaceId} member={member} />
            )}
            {member.settings ? <ServiceTiers backend={backend} spaceId={spaceId} section={member.settings} /> : null}
            <MemberModels backend={backend} spaceId={spaceId} member={member} connected={!known || memberConnected(member, credentials)} />
            <ServiceAddress key={`address:${member.id}`} backend={backend} spaceId={spaceId} member={member} />
          </>
        ) : null}
      </Roster>
      {ready && rowMenu && menuFamily && (
        <ProviderRowMenu
          familyId={menuFamily.id}
          label={menuFamily.name}
          custom={familyCustomOf(menuFamily)}
          enabled={familyEnabledOf(menuFamily)}
          x={rowMenu.x}
          y={rowMenu.y}
          onClose={() => setRowMenu(null)}
          {...(ready.toggles ? { onToggleEnabled: () => toggleFamily(menuFamily), onRemove: () => removeFamily(menuFamily) } : {})}
          onEdit={() => setEndpointDialog({ open: true, editingId: menuFamily.members[0]?.id })}
          onDelete={() => removeEndpoint(menuFamily)}
          deleteConfirmLabel={t('modelServices.endpointDeleteConfirm')}
        />
      )}
      {ready && adding && (
        <AddProviderDialog
          families={addable}
          hasKey={hasKey}
          onPick={addFamily}
          {...(ready.customEndpoints
            ? {
                onAddEndpoint: () => {
                  setAdding(false)
                  setEndpointDialog({ open: true })
                },
              }
            : {})}
          onClose={() => setAdding(false)}
        />
      )}
      {ready?.customEndpoints && (
        <CustomProviderDialog
          shape="endpoint"
          open={endpointDialog.open}
          {...(editingForm && endpointDialog.editingId ? { initial: editingForm, editingId: endpointDialog.editingId } : {})}
          onClose={() => setEndpointDialog({ open: false })}
          onSave={async (form) => {
            if (endpointDialog.editingId) {
              const saved = await backend.updateEndpoint(spaceId, endpointDialog.editingId, { name: form.name, baseUrl: form.baseUrl, thinkingWire: form.thinkingWire ?? 'none' })
              if (saved) setEndpointDialog({ open: false })
              return saved
            }
            const created = await backend.addEndpoint(spaceId, { name: form.name, baseUrl: form.baseUrl, apiKey: form.apiKey, thinkingWire: form.thinkingWire ?? 'none' })
            if (created === null) return false
            setEndpointDialog({ open: false })
            setSelectedId(created)
            setView('detail')
            return true
          }}
        />
      )}
    </div>
  )
}

function endpointFormOf(member: ServiceProvider): CustomProviderForm {
  return { name: member.name, description: '', dialect: DEFAULT_CUSTOM_DIALECT, baseUrl: member.custom?.baseUrl ?? '', apiKey: '', model: '', modelsUrl: '', headers: [], thinkingWire: member.custom?.thinkingWire ?? 'none' }
}

function ServiceTiers({ backend, spaceId, section }: { backend: ProviderSettingsBackend; spaceId: string; section: string }) {
  const key = backend.tierKey(spaceId, section)
  useEffect(() => {
    void backend.tiers.get(key).ensure()
  }, [backend, key])
  const tiers = useQuery(backend.tiers.get(key)).data
  const pending = useAsyncPending(backend.tierWrites, section)
  if (!tiers || tiers.length === 0) return null
  return (
    <RowGroup data-testid={`service-tier-${section}`}>
      {tiers.map((tier) => (
        <Row key={tier.key} label={tier.title} {...(tier.note ? { help: tier.note } : {})} wrap>
          <Select
            label={tier.title}
            options={tier.options.map((option) => ({ value: option.value, label: option.label }))}
            value={tier.value}
            onChange={(value) => void backend.setTier(spaceId, tier, value)}
            disabled={pending}
          />
        </Row>
      ))}
    </RowGroup>
  )
}

function MemberModels({ backend, spaceId, member, connected }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider; connected: boolean }) {
  const t = useT()
  const catalog = useQuery(backend.catalog.get(spaceId)).data
  const models = useMemo(() => (catalog?.models ?? []).filter((model) => model.providerId === member.id), [catalog, member.id])
  useAsyncPending(backend.thinkingWrites)
  useEffect(() => {
    if (member.enabled) void backend.recheckModels(spaceId, member.id)
  }, [backend, spaceId, member.id, member.enabled])
  const note = modelListNoteOf(t, member, connected, models.length, Date.now())
  const familyNote = PROVIDER_MODEL_NOTES[member.family]
  const help = [member.shown ? t('modelServices.shownHelp') : '', familyNote ? t(familyNote) : '', note.help].filter(Boolean).join(' ')
  const refreshable = connected && member.modelList !== null && member.modelList.problem !== 'unsupported'
  return (
    <ServiceModelList
      key={member.id}
      providerId={member.id}
      models={models}
      billing={member.kind === 'subscription' ? 'plan' : member.billing}
      placementToken={`${spaceId}:${member.id}:${member.modelList?.fetchedAt ?? ''}`}
      {...(member.shown
        ? {
            shown: {
              models: member.shown.models,
              defaultModel: member.shown.defaultModel,
              onShown: (modelId: string, shown: boolean) => void backend.setModelShown(spaceId, member.id, modelId, shown),
              onDefault: (modelId: string) => void backend.setDefaultModel(spaceId, member.id, modelId),
            },
          }
        : {})}
      pendingOf={(modelId) => backend.thinkingWrites.isPending(backend.modelKey(member.id, modelId))}
      onThinking={(modelId, level) => void backend.setThinking(spaceId, member.id, modelId, level)}
      {...(note.status ? { note: note.status } : {})}
      {...(help ? { help } : {})}
      {...(refreshable
        ? {
            refresh: {
              action: backend.providerWrites,
              pendingKey: backend.providerKey('list', member.id),
              label: t('modelServices.listRefreshFor', { name: member.name }),
              onRefresh: () => void backend.refreshModels(spaceId, member.id),
            },
          }
        : {})}
    />
  )
}

