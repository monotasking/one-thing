import { useEffect, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Field } from '../../ui/Field'
import { Select } from '../../ui/Select'
import { useT } from '../../i18n'
import { useFrozenFlags } from '../../ui/list-placement'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { providerSettingsBackend } from '../../data/provider-settings'
import type { ProviderSettingsBackend, ServiceProvider, ServiceTier } from '../../data/provider-settings'
import { useCredentialsLocked } from '../../data/credentials-lock-source'
import { useCurrentSpaceId } from '../../workspace/current'
import { IDLE_AUTH_FLOW } from '../auth'
import { filterRailRows } from '../projection'
import { DEFAULT_CUSTOM_DIALECT, type CustomProviderForm } from '../store'
import {
  balanceTextOf,
  familyCustomOf,
  enabledFirst,
  familyConfiguredOf,
  familyListedOf,
  familyEnabledOf,
  isServiceAddress,
  memberConnected,
  modelListNoteOf,
  serviceAccountNoteOf,
  serviceAuthStatusOf,
  serviceConnectedCountOf,
  serviceFamiliesOf,
  serviceFamilyViewOf,
  serviceModeOf,
  servicePoolOf,
  serviceRailRowsOf,
  serviceTabsOf,
} from '../model-services'
import type { ServiceFamily } from '../model-services'
import { AddProviderDialog } from './AddProviderDialog'
import { CredentialPool } from './CredentialPool'
import { CustomProviderDialog } from './CustomProviderDialog'
import { BaseUrlRow } from './ModeCard'
import { OAuthCard } from './OAuthCard'
import { ProviderDetail } from './ProviderDetail'
import { ProviderRail } from './ProviderRail'
import { ProviderRowMenu } from './ProviderRowMenu'
import { ProviderSettingsPanel } from './ProviderSettingsPanel'
import { ServiceModelList } from './ServiceModelList'
import { PROVIDER_MODEL_NOTES } from '../provider-model-notes'
import s from './ProviderSettingsPanel.module.css'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'

/**
 * **设置 ·「模型服务」那一页**:新后端下画 `ModelServicesPanel`,旧后端下画旧的那块面(一个字没改)。
 *
 * 挑哪一块不在这里判后端:新后端这一块是一门只有新实现的业务,数据层 `providerSettingsBackend()` 在旧后端下答
 * `undefined`(判据只在 `data/backends.ts` 那一处),这里只看它答没答 —— 与会话总览挑新旧列表同一个形
 * (`expose/components/ExposeView.tsx`)。连通之后才挂载设置页,所以一程里不会两支来回换。
 */
export function ModelServicesPage() {
  const backend = providerSettingsBackend()
  if (backend) return <ModelServicesPanel backend={backend} />
  return <ProviderSettingsPanel />
}

/** 凭证读得到没有的那一格「事实」(旧页那几件只在要说「状态未知」时读它)。 */
const NO_CREDENTIALS: readonly never[] = []

/**
 * 新后端下的「模型服务」面。左栏一家一行(同一家的几种接法 —— 比如 OpenAI 的 API 钥匙与 ChatGPT 订阅登录 —— 是
 * 一行,点进去用分段器选接法);右边是这一种接法的钥匙池或订阅账号、档位(「钥匙是在哪开的」)与型号表。
 *
 * 件全是旧页那几件(名册、家的头、钥匙池、订阅登录卡、登录流那一屏);新后端这一边**没有**的那几样,件上那一口
 * 不交就不画:轮换策略(新后端没有可选的策略:出错就按先后换下一把,是后端的规矩不是设置)/ 手填型号 / 改上下文窗口 /
 * 订阅用量。换密钥 / 改备注 / 上下移与旧页一样。头上那颗开关是「在这个工作区启用」(按工作区记,一家的几种接法一起开关;
 * 名册行右键同一个动作);用钥匙接的内置服务商有一格「服务地址(选填)」(中转站),订阅登录的没有;型号表是后端从厂商那边
 * 现拉的(卡头一句说从哪拉的、什么时候,拉不到为什么),卡头一颗「刷新」;左栏底下「＋ 自定义端点」填名字、地址、钥匙与思考怎么开,
 * 端点的地址在详情里改、名字与思考怎么开在「编辑这个端点」里改,删在名册行的右键菜单里(连它的钥匙一起删)。新后端有、旧页没有的几样
 * 件上多了一口:停用一把钥匙、查余额、「正在用」(后端说的,一把出错换到下一把时它跟着挪)、一把钥匙或一个账号上次出错的
 * 原因与时刻、退出登录与删除账号分成两项、浏览器跳不回来时贴回调地址、每型的思考档、新会话用哪一型。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 * ① 生命周期:设置页挂上即挂;只住在设置页这一种宿主里(`fill` 页,两栏吃满高度,滚动归详情列)。挂上订一次推送
 *    (幂等,`backend.start()`),确保当前工作区的目录与凭证问过;换工作区 = 换一格 query 键(旧那一格的内容不带过来)。
 *    选中哪一家、哪种接法、左栏检索词、右键菜单开在哪、端点对话框开没开是这块面自己的 `useState`,卸载就忘(下次开面
 *    落在第一家);加完一个端点选中它。
 * ② UI 生命状态:首载(目录 `phase === 'initial'`)一句「正在读取」;读不到且手上没有旧的 → 一句 + 重试;ready;
 *    凭证锁着 → 左栏行尾锁图标、读数「状态未知」(锁着时后端答空池,不说「未配置」),顶部横幅由
 *    `credentials-lock-source` 说;超量(十几家、一家十几把钥匙、十几型)各件自己截断 / 滚动。
 * ③ UI 交互状态:加 / 删 / 换值 / 改备注 / 上下移整池一格忙态(钥匙池那条输入条等它的下降沿);停用 / 查余额只禁那一行;思考档逐型;
 *    档位逐节;登录流的忙态在那一条流上;启用开关按家一格(先就地翻过去,没写成退回);服务地址、刷新型号表、改端点各按
 *    接法一格,钮自己变字;服务地址没存上就地一句(不合格 / 没写成)。
 */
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
  const live = useStore(backend.live)

  const listed = useMemo(() => serviceFamiliesOf(catalog.data?.providers ?? []), [catalog.data])
  const settled = catalog.data !== undefined && (credentialsQuery.data !== undefined || Boolean(credentialsQuery.error) || credentialsLocked)
  const opened = `${spaceId}:${settled}:${known}`
  const enabledAtOpen = useFrozenFlags(listed, (one) => one.id, familyEnabledOf, opened)
  const [adding, setAdding] = useState(false)
  const families = enabledFirst(listed.filter((one) => familyListedOf(one, credentials)), enabledAtOpen)
  const hasKey = (one: ServiceFamily): boolean => known && familyConfiguredOf(one, credentials)
  const unlisted = listed.filter((one) => !familyListedOf(one, credentials))
  const addable = [...unlisted.filter(hasKey), ...unlisted.filter((one) => !hasKey(one))]
  const familyViews = families.map(serviceFamilyViewOf)
  const rows = serviceRailRowsOf(families, credentials, known)
  const [query, setQuery] = useState('')
  const visibleRows = filterRailRows(rows, familyViews, query)
  const connected = serviceConnectedCountOf(families, credentials)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pickedMember, setPickedMember] = useState<Record<string, string>>({})
  const [rowMenu, setRowMenu] = useState<{ familyId: string; x: number; y: number } | null>(null)
  const [endpointDialog, setEndpointDialog] = useState<{ open: boolean; editingId?: string }>({ open: false })
  const family = families.find((one) => one.id === selectedId) ?? families[0]
  const member: ServiceProvider | undefined = family
    ? family.members.find((one) => one.id === pickedMember[family.id]) ?? family.members[0]
    : undefined

  const poolBusy = useAsyncPending(backend.keyWrites, member ? backend.poolKey(member.id) : 'pool:')
  const lastError = member ? live.poolErrors[member.id] : undefined
  const authStatus = useMemo(() => (member ? serviceAuthStatusOf(member, credentials, lastError) : undefined), [member, credentials, lastError])
  const enabledPending = useAsyncPending(backend.providerWrites, family ? backend.familyKey(family.id) : 'family:')
  const customPending = useAsyncPending(backend.providerWrites, member ? backend.providerKey('endpoint', member.id) : 'endpoint:')
  const menuFamily = rowMenu ? families.find((one) => one.id === rowMenu.familyId) : undefined
  const editing = endpointDialog.editingId ? families.flatMap((one) => one.members).find((one) => one.id === endpointDialog.editingId) : undefined
  const editingForm = useMemo(() => (editing ? endpointFormOf(editing) : undefined), [editing])
  const toggleFamily = (target: typeof family): void => {
    if (target) void backend.setFamilyEnabled(spaceId, target.id, target.members.map((one) => one.id), !familyEnabledOf(target))
  }

  const removeFamily = (target: ServiceFamily): void => {
    void backend.removeFamily(spaceId, target.id, target.members.map((one) => one.id))
  }

  const addFamily = (target: ServiceFamily): void => {
    setAdding(false)
    setQuery('')
    setSelectedId(target.id)
    if (catalog.data?.toggles) void backend.setFamilyEnabled(spaceId, target.id, target.members.map((one) => one.id), true)
  }

  if ((catalog.phase === 'initial' && !catalog.error) || (catalog.data && !settled)) {
    return (
      <div className={s.panel}>
        <p className={s.state}>{t('providers.loading')}</p>
      </div>
    )
  }

  if (!catalog.data) {
    return (
      <div className={s.panel}>
        <div className={s.state}>
          <span>
            {t('providers.loadFailed')}
            {catalog.error ? ` · ${catalog.error}` : ''}
          </span>
          <Button size="sm" onClick={() => void backend.catalog.get(spaceId).refetch()}>
            {t('providers.retry')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={s.panel} data-testid="providers-panel" data-backend-shape="services">
      <ProviderRail
        rows={visibleRows}
        credentialsLocked={credentialsLocked}
        connectedCount={connected}
        selectedId={family?.id ?? null}
        query={query}
        onQuery={setQuery}
        onSelect={setSelectedId}
        {...(catalog.data.toggles || catalog.data.customEndpoints ? { onRowMenu: (familyId: string, x: number, y: number) => setRowMenu({ familyId, x, y }) } : {})}
        {...(rows.length === 0 ? { emptyText: t('modelServices.railNone') } : {})}
        {...(catalog.data.customEndpoints || addable.length > 0 ? { onAddCustom: () => setAdding(true), addLabel: t('modelServices.addRail') } : {})}
      />
      {family && member ? (
        <ProviderDetail
          key={family.id}
          family={serviceFamilyViewOf(family)}
          mode={serviceModeOf(member)}
          tabs={family.members.length > 1 ? serviceTabsOf(family, credentials, known) : []}
          onSelectMode={(providerId) => setPickedMember((prev) => ({ ...prev, [family.id]: providerId }))}
          {...(catalog.data.toggles
            ? {
                enabled: familyEnabledOf(family),
                enabledPending,
                enableLabel: { text: t('providers.enable'), aria: t('modelServices.enableInSpaceFor', { name: family.name }), help: t('modelServices.enableInSpaceHelp') },
                onToggleEnabled: () => toggleFamily(family),
              }
            : {})}
          customPending={customPending}
          {...(catalog.data.toggles && !familyCustomOf(family) ? { onRemove: () => removeFamily(family) } : {})}
          {...(familyCustomOf(family) ? { onEditCustom: () => setEndpointDialog({ open: true, editingId: member.id }) } : {})}
        >
          {member.kind === 'subscription' ? (
            <OAuthCard
              status={authStatus}
              flow={live.flows[member.id] ?? IDLE_AUTH_FLOW}
              busy={poolBusy}
              onSignIn={() => void backend.signIn(spaceId, member.id)}
              onReauth={(entryId) => void backend.signIn(spaceId, member.id, entryId)}
              onCode={(text) => backend.setSignInText(member.id, text)}
              onSubmitCode={() => void backend.submitSignInText(member.id)}
              onCancel={() => void backend.cancelSignIn(member.id)}
              onOpenAuthPage={() => void backend.openSignInPage(member.id)}
              onSignOut={(entryId) => void backend.removeCredential(spaceId, member.id, entryId)}
              onLogout={(entryId) => void backend.logout(spaceId, member.id, entryId)}
              noteOf={(entryId) => serviceAccountNoteOf(t, member, credentials, entryId)}
            />
          ) : (
            <KeyPool backend={backend} spaceId={spaceId} member={member} />
          )}
          {member.settings && <TierCard backend={backend} spaceId={spaceId} section={member.settings} />}
          <AddressCard key={member.id} backend={backend} spaceId={spaceId} member={member} />
          <MemberModels backend={backend} spaceId={spaceId} member={member} connected={!known || memberConnected(member, credentials)} />
        </ProviderDetail>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t('modelServices.railNone')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
      {rowMenu && menuFamily && (
        <ProviderRowMenu
          familyId={menuFamily.id}
          label={menuFamily.name}
          custom={familyCustomOf(menuFamily)}
          enabled={familyEnabledOf(menuFamily)}
          x={rowMenu.x}
          y={rowMenu.y}
          onClose={() => setRowMenu(null)}
          {...(catalog.data.toggles ? { onToggleEnabled: () => toggleFamily(menuFamily), onRemove: () => removeFamily(menuFamily) } : {})}
          onEdit={() => setEndpointDialog({ open: true, editingId: menuFamily.members[0]?.id })}
          onDelete={() => {
            const target = menuFamily.members[0]
            if (target) void backend.removeEndpoint(spaceId, target.id)
          }}
          deleteConfirmLabel={t('modelServices.endpointDeleteConfirm')}
        />
      )}
      {adding && (
        <AddProviderDialog
          families={addable}
          hasKey={hasKey}
          onPick={addFamily}
          {...(catalog.data.customEndpoints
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
      {catalog.data.customEndpoints && (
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
            return true
          }}
        />
      )}
    </div>
  )
}

/** 改一个自定义端点时对话框的底本:名字、地址与思考怎么开(钥匙在它自己的钥匙池里管,这里空着)。 */
function endpointFormOf(member: ServiceProvider): CustomProviderForm {
  return { name: member.name, description: '', dialect: DEFAULT_CUSTOM_DIALECT, baseUrl: member.custom?.baseUrl ?? '', apiKey: '', model: '', modelsUrl: '', headers: [], thinkingWire: member.custom?.thinkingWire ?? 'none' }
}

/**
 * 「服务地址」那一格:用钥匙接的内置服务商是选填(留空用官方地址,中转站填它给的);自定义端点是它自己的地址(必填)。
 * 订阅登录的没有这一格。没存上的原因(不合格 / 没写成)就地画在这一格下面,换一种接法时清掉(`key` 是接法 id)。
 */
function AddressCard({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
  const t = useT()
  const [error, setError] = useState<string | undefined>(undefined)
  if (member.custom) {
    return (
      <Card data-testid={`service-address-${member.id}`}>
        <BaseUrlRow
          providerId={member.id}
          dialOwned={false}
          custom
          stored={member.custom.baseUrl}
          fallback=""
          pending={{ action: backend.providerWrites, key: backend.providerKey('endpoint', member.id) }}
          text={{ label: t('modelServices.endpointBaseUrl'), help: t('modelServices.endpointBaseUrlHelp'), save: t('modelServices.baseUrlSave'), required: t('modelServices.endpointBaseUrlRequired') }}
          {...(error === undefined ? {} : { error })}
          onSave={(baseUrl) => {
            if (!isServiceAddress(baseUrl)) {
              setError(t('modelServices.baseUrlInvalid'))
              return
            }
            void backend.updateEndpoint(spaceId, member.id, { name: member.name, baseUrl }).then((saved) => setError(saved ? undefined : t('modelServices.baseUrlFailed')))
          }}
        />
      </Card>
    )
  }
  if (!member.baseUrl) return null
  return (
    <Card data-testid={`service-address-${member.id}`}>
      <BaseUrlRow
        providerId={member.id}
        dialOwned={false}
        custom={false}
        stored={member.baseUrl.value ?? ''}
        fallback={member.baseUrl.fallback}
        pending={{ action: backend.providerWrites, key: backend.providerKey('address', member.id) }}
        text={{ label: t('modelServices.baseUrl'), help: t('modelServices.baseUrlHelp'), save: t('modelServices.baseUrlSave') }}
        {...(error === undefined ? {} : { error })}
        onSave={(baseUrl) => {
          void backend.setBaseUrl(spaceId, member.id, baseUrl).then((result) => {
            setError(result === 'saved' ? undefined : result === 'invalid' ? t('modelServices.baseUrlInvalid') : t('modelServices.baseUrlFailed'))
          })
        }}
      />
    </Card>
  )
}

/** 一种钥匙接法的钥匙池。 */
function KeyPool({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
  const t = useT()
  const credentials = useQuery(backend.credentials.get(spaceId)).data ?? NO_CREDENTIALS
  const live = useStore(backend.live)
  const busy = useAsyncPending(backend.keyWrites, backend.poolKey(member.id))
  /* 「这一行在写」按行问;订一次整只 mutation 的变化,各行在渲染时现问(逐格,律③)。 */
  useAsyncPending(backend.keyWrites)
  const pool = useMemo(() => servicePoolOf(member, credentials), [member, credentials])
  return (
    <CredentialPool
      providerId={member.id}
      pool={pool}
      busy={busy}
      error={live.poolErrors[member.id]}
      onAdd={(secret, label) => void backend.addKey(spaceId, member.id, secret, label)}
      onReplace={(entryId, secret) => void backend.updateKey(spaceId, member.id, entryId, { secret })}
      onRelabel={(entryId, label) => void backend.updateKey(spaceId, member.id, entryId, { label })}
      onMove={(entryId, delta) => void backend.moveKey(spaceId, member.id, entryId, delta)}
      onRemove={(entryId) => void backend.removeCredential(spaceId, member.id, entryId)}
      onSetDisabled={(entryId, disabled) => void backend.setDisabled(spaceId, member.id, entryId, disabled)}
      {...(member.balance ? { onCheckBalance: (entryId: string) => void backend.checkBalance(spaceId, entryId) } : {})}
      rowBusy={(entryId) => backend.keyWrites.isPending(backend.rowKey(entryId)) || live.balances[entryId]?.state === 'checking'}
      balanceOf={(entryId) => balanceTextOf(t, live.balances[entryId])}
    />
  )
}

/**
 * 档位卡:那一节设置里带标题的枚举键(「钥匙是在哪开的」)。一格一个下拉(与旧页计费档位那一行同一个形:选项名
 * 都是整句,设置页常被摆进窄浮窗,分段器会把它们折成两行);那一句说明(选错的代价,后端那只扩展写的)收进标题旁的「?」。
 * 改了就写那一格,目录随之换成那一档的型号。一格都没有就整张不画。
 */
function TierCard({ backend, spaceId, section }: { backend: ProviderSettingsBackend; spaceId: string; section: string }) {
  const key = backend.tierKey(spaceId, section)
  useEffect(() => {
    void backend.tiers.get(key).ensure()
  }, [backend, key])
  const tiers = useQuery(backend.tiers.get(key)).data
  const pending = useAsyncPending(backend.tierWrites, section)
  if (!tiers || tiers.length === 0) return null
  return (
    <Card data-testid={`service-tier-${section}`}>
      {tiers.map((tier) => (
        <TierRow key={tier.key} tier={tier} pending={pending} onChange={(value) => void backend.setTier(spaceId, tier, value)} />
      ))}
    </Card>
  )
}

function TierRow({ tier, pending, onChange }: { tier: ServiceTier; pending: boolean; onChange: (value: string) => void }) {
  const options = tier.options.map((option) => ({ value: option.value, label: option.label }))
  return (
    <Field label={tier.title} {...(tier.note ? { help: tier.note } : {})}>
      <Select size="sm" options={options} value={tier.value} onChange={onChange} disabled={pending} label={tier.title} />
    </Field>
  )
}

/**
 * 一种接法的型号表。卡头下面一句只在此刻要让人看见时才有(正在获取 / 取不到为什么);列表从哪来、什么时候进卡标题旁的
 * 「?」(`modelListNoteOf`,10-26 文案规矩)。接上了(有钥匙或登录着)且这一家有型号列表接口时卡头画「刷新」。
 */
function MemberModels({ backend, spaceId, member, connected }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider; connected: boolean }) {
  const t = useT()
  const catalog = useQuery(backend.catalog.get(spaceId)).data
  const models = useMemo(() => (catalog?.models ?? []).filter((model) => model.providerId === member.id), [catalog, member.id])
  useAsyncPending(backend.thinkingWrites)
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

