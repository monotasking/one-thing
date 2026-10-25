import { useEffect, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Field } from '../../ui/Field'
import { Select } from '../../ui/Select'
import { useT } from '../../i18n'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { providerSettingsBackend } from '../../data/provider-settings'
import type { ProviderSettingsBackend, ServiceProvider, ServiceTier } from '../../data/provider-settings'
import { useNewSessionModel } from '../../data/next/model-defaults-next'
import { useCredentialsLocked } from '../../data/credentials-lock-source'
import { useCurrentSpaceId } from '../../workspace/current'
import { IDLE_AUTH_FLOW } from '../auth'
import { filterRailRows } from '../projection'
import {
  balanceTextOf,
  serviceAuthStatusOf,
  serviceConnectedCountOf,
  serviceFamiliesOf,
  serviceFamilyViewOf,
  serviceModeOf,
  servicePoolOf,
  serviceRailRowsOf,
  serviceTabsOf,
} from '../model-services'
import { CredentialPool } from './CredentialPool'
import { OAuthCard } from './OAuthCard'
import { ProviderDetail } from './ProviderDetail'
import { ProviderRail } from './ProviderRail'
import { ProviderSettingsPanel } from './ProviderSettingsPanel'
import { ServiceModelList } from './ServiceModelList'
import s from './ProviderSettingsPanel.module.css'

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
 * 不交就不画:换密钥 / 改备注 / 上下移 / 轮换策略 / 启用这一家 / 自定义服务商 / 手填型号 / 改上下文窗口 / 改地址 /
 * 订阅用量。新后端有、旧页没有的几样件上多了一口:停用一把钥匙、查余额、「正在用」、退出登录与删除账号分成两项、
 * 浏览器跳不回来时贴回调地址、每型的思考档、新会话用哪一型。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 * ① 生命周期:设置页挂上即挂;只住在设置页这一种宿主里(`fill` 页,两栏吃满高度,滚动归详情列)。挂上订一次推送
 *    (幂等,`backend.start()`),确保当前工作区的目录与凭证问过;换工作区 = 换一格 query 键(旧那一格的内容不带过来)。
 *    选中哪一家、哪种接法、左栏检索词是这块面自己的 `useState`,卸载就忘(下次开面落在第一家)。
 * ② UI 生命状态:首载(目录 `phase === 'initial'`)一句「正在读取」;读不到且手上没有旧的 → 一句 + 重试;ready;
 *    凭证锁着 → 左栏行尾锁图标、读数「状态未知」(锁着时后端答空池,不说「未配置」),顶部横幅由
 *    `credentials-lock-source` 说;超量(十几家、一家十几把钥匙、十几型)各件自己截断 / 滚动。
 * ③ UI 交互状态:加 / 删钥匙整池一格忙态(钥匙池那条输入条等它的下降沿);停用 / 查余额只禁那一行;思考档逐型;
 *    档位逐节;登录流的忙态在那一条流上。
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

  const families = useMemo(() => serviceFamiliesOf(catalog.data?.providers ?? []), [catalog.data])
  const familyViews = useMemo(() => families.map(serviceFamilyViewOf), [families])
  const rows = useMemo(() => serviceRailRowsOf(families, credentials, known), [families, credentials, known])
  const [query, setQuery] = useState('')
  const visibleRows = useMemo(() => filterRailRows(rows, familyViews, query), [rows, familyViews, query])
  const connected = useMemo(() => serviceConnectedCountOf(families, credentials), [families, credentials])

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pickedMember, setPickedMember] = useState<Record<string, string>>({})
  const family = families.find((one) => one.id === selectedId) ?? families[0]
  const member: ServiceProvider | undefined = family
    ? family.members.find((one) => one.id === pickedMember[family.id]) ?? family.members[0]
    : undefined

  const poolBusy = useAsyncPending(backend.keyWrites, member ? backend.poolKey(member.id) : 'pool:')
  const lastError = member ? live.poolErrors[member.id] : undefined
  const authStatus = useMemo(() => (member ? serviceAuthStatusOf(member, credentials, lastError) : undefined), [member, credentials, lastError])

  if (catalog.phase === 'initial' && !catalog.error) {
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
      />
      {family && member ? (
        <ProviderDetail
          family={serviceFamilyViewOf(family)}
          mode={serviceModeOf(member)}
          tabs={family.members.length > 1 ? serviceTabsOf(family, credentials, known) : []}
          onSelectMode={(providerId) => setPickedMember((prev) => ({ ...prev, [family.id]: providerId }))}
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
            />
          ) : (
            <KeyPool backend={backend} spaceId={spaceId} member={member} />
          )}
          {member.settings && <TierCard backend={backend} spaceId={spaceId} section={member.settings} />}
          <MemberModels backend={backend} spaceId={spaceId} member={member} />
        </ProviderDetail>
      ) : (
        <p className={s.detailState}>{t('providers.railEmpty')}</p>
      )}
    </div>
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
 * 都是整句,设置页常被摆进窄浮窗,分段器会把它们折成两行);下面一句说明(选错的代价,后端那只扩展写的)。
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
    <Field label={tier.title} hint={tier.note || undefined}>
      <Select size="sm" options={options} value={tier.value} onChange={onChange} disabled={pending} label={tier.title} />
    </Field>
  )
}

/** 一种接法的型号表。 */
function MemberModels({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
  const catalog = useQuery(backend.catalog.get(spaceId)).data
  const models = useMemo(() => (catalog?.models ?? []).filter((model) => model.providerId === member.id), [catalog, member.id])
  const chosen = useNewSessionModel(spaceId)
  useAsyncPending(backend.thinkingWrites)
  return (
    <ServiceModelList
      providerId={member.id}
      models={models}
      subscription={member.kind === 'subscription'}
      newSessionModel={chosen?.providerId === member.id ? chosen.modelId : null}
      pendingOf={(modelId) => backend.thinkingWrites.isPending(backend.modelKey(member.id, modelId))}
      onThinking={(modelId, level) => void backend.setThinking(spaceId, member.id, modelId, level)}
      onUseForNewSessions={(modelId) => backend.useForNewSessions(spaceId, member.id, modelId)}
    />
  )
}

