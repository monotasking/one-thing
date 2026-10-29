import { useEffect, useState } from 'react'
import { AsyncButton } from '../../ui/AsyncButton'
import { Card } from '../../ui/Card'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { Select } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { useInlineEdit } from '../../ui/inline-edit'
import { useT } from '../../i18n'
import type { AsyncSource } from '../../data/kernel'
import { providerDialsOf, regionRowApplies, storedDialsOf } from '../dials'
import type { ProviderDialField, ProviderDialSpec } from '../dials'
import { settingsKey, settingsMutation } from '../store'
import { CredentialPool } from './CredentialPool'
import { OAuthCard } from './OAuthCard'
import { UsageCard } from './UsageCard'
import { providerHasQuotaSource } from '../projection'
import type { PoolView } from '../projection'
import type { AuthFlowState } from '../auth'
import type { ProviderMode } from '../types'
import type { OAuthStatusResponse } from '@shared/ipc/oauth'
import type { ProviderConfig, ProviderQuotaResponse } from '@shared/ipc/providers'
import type { SourceStatus } from '../store'
import s from './ModeCard.module.css'

/**
 * 一坑一张卡。**四种坑各说各的话** —— 不合并成一句「这里配一下」。
 *
 *   api          密钥池(多钥 / 顺序 / 轮换)+ 计费档位 + Base URL
 *   subscription 登录卡(三种流)+ 订阅用量(只有后端真给数的那家才画)
 *   acp          本机进程,零凭证
 *   custom       用户自建端点(改它走头上那颗「编辑」)
 *
 * 计费档位只有三家有(千问 / Kimi / 智谱),判据是名册下发的 `dials` 在不在
 * (`providerDialsOf(mode)` 返回不返回 null)—— **不是**在这里写一串 `providerId === 'qwen' || …`。
 */

export function ModeCard(props: {
  mode: ProviderMode
  config: ProviderConfig | undefined
  /**
   * **计费档位**此刻在写吗(`dials:` 那一格)。档位是这张卡上唯一走设置写路的东西,
   * 所以它只收这一格 —— 从前收的是整面共享的 `saving`,勾一个模型也会把档位禁灰。
   */
  dialsPending: boolean

  pool: PoolView
  poolBusy: boolean
  poolError?: string
  onAddKey: (apiKey: string, label: string) => void
  onReplaceKey: (entryId: string, apiKey: string) => void
  /** 只改这一条的备注名(原地,与密钥那一格互斥)。 */
  onRelabelKey: (entryId: string, label: string) => void
  onRemoveKey: (entryId: string) => void
  onMoveKey: (entryId: string, delta: -1 | 1) => void
  onRotation: (policy: string) => void
  onDials: (apiMode: string, region: string) => void
  /** 手改端点。空串 = 回落缺省(自定义家由这一格自己挡住空值)。 */
  onBaseUrl: (baseUrl: string) => void

  /** 登录态(后端答的,带这个空间这一家的 `accounts[]`,批 8)。 */
  authStatus: OAuthStatusResponse | undefined
  authFlow: AuthFlowState
  /** 添加账号(新登录,追加一条)。 */
  onSignIn: () => void
  /** 重新授权那一条。 */
  onReauth: (entryId: string) => void
  onAuthCode: (code: string) => void
  onSubmitAuthCode: () => void
  onCancelAuth: () => void
  onOpenAuthPage: () => void
  /** 退出那一个账号(删本空间那一条)。 */
  onSignOut: (entryId: string) => void

  /**
   * 一条凭证的配额(批 5)。`response === null` = 后端说这家没有配额源;`undefined` =
   * 还没问过。两者都不画东西。
   */
  quotaOf: (credentialId: string) => {
    response: ProviderQuotaResponse | null | undefined
    status: SourceStatus
    error?: string
  }
  onRefreshQuota: (credentialId: string) => void
  /** API 模式每行余额的读法(「¥123.45」);没数答 null。 */
  balanceOf: (credentialId: string) => string | null
  /**
   * 订阅坑那颗「订阅额度用完时切到 API 密钥」(批 6 §9.2)。缺席 = 不画:这家没有同家的
   * API 半边,或那一半还一把密钥都没配 —— 开关拨了也接不到任何东西。
   */
  subscriptionFallback?: {
    checked: boolean
    pending: boolean
    onChange: (next: boolean) => void
  }
}) {
  const t = useT()
  const { mode } = props

  if (mode.kind === 'api' || mode.kind === 'custom') {
    return (
      <>
        <CredentialPool
          providerId={mode.providerId}
          pool={props.pool}
          busy={props.poolBusy}
          error={props.poolError}
          onAdd={props.onAddKey}
          onReplace={props.onReplaceKey}
          onRelabel={props.onRelabelKey}
          onRemove={props.onRemoveKey}
          onMove={props.onMoveKey}
          onRotation={props.onRotation}
          hasQuotaSource={providerHasQuotaSource(mode)}
          balanceOf={props.balanceOf}
        />
        <DialsCard
          spec={providerDialsOf(mode)}
          config={props.config}
          pending={props.dialsPending}
          onDials={props.onDials}
        />
        <Card>
          <BaseUrlRow
            providerId={mode.providerId}
            dialOwned={providerDialsOf(mode) !== null}
            custom={mode.kind === 'custom'}
            stored={props.config?.baseUrl ?? ''}
            fallback={mode.defaultBaseUrl}
            onSave={props.onBaseUrl}
          />
        </Card>
      </>
    )
  }

  if (mode.kind === 'subscription') {
    const oauthRows = props.pool.rows.filter((row) => row.authType === 'oauth')
    return (
      <>
        <OAuthCard
          status={props.authStatus}
          flow={props.authFlow}
          busy={props.poolBusy}
          onSignIn={props.onSignIn}
          onReauth={props.onReauth}
          onCode={props.onAuthCode}
          onSubmitCode={props.onSubmitAuthCode}
          onCancel={props.onCancelAuth}
          onOpenAuthPage={props.onOpenAuthPage}
          onSignOut={props.onSignOut}
          /* 订阅账号的顺序就是池序(「用完换下一个」下的优先级)—— 与密钥行同一口 `moveCredential`。 */
          onMove={props.onMoveKey}
          policy={props.pool.policy}
          policyUnavailable={props.pool.policyUnavailable}
          onRotation={props.onRotation}
        />
        {/*
          用量卡:每个登录过的账号一张(多账号时标题里写是哪个号)。`response === null`
          = **后端说这家没有配额源**(unsupported),那时整块不画;`undefined` = 还没问过。
        */}
        {oauthRows.map((row) => {
          const { response, status, error } = props.quotaOf(row.id)
          if (!response) return null
          return (
            <UsageCard
              key={row.id}
              quota={response.quota}
              {...(oauthRows.length > 1 ? { account: row.oauthAccount || row.label } : {})}
              status={status}
              error={error}
              onRefresh={() => props.onRefreshQuota(row.id)}
            />
          )
        })}
        {props.subscriptionFallback && (
          <Card>
            <div className={s.switchRow}>
              <span className={s.switchLabel}>{t('providers.subFallbackApi')}</span>
              <Switch
                checked={props.subscriptionFallback.checked}
                onChange={props.subscriptionFallback.onChange}
                disabled={props.subscriptionFallback.pending}
                label={t('providers.subFallbackApi')}
              />
            </div>
          </Card>
        )}
      </>
    )
  }

  return (
    <Card>
      <p className={s.note}>{t('providers.localIntro')}</p>
    </Card>
  )
}

/**
 * 计费档位。**选错会真扣钱**,所以这张卡上的每一句话都是从生产那张表逐字搬来的
 * (理由与表本身写在 `providers/dials.ts` 文件头)。
 *
 * 地区那一行会**整行收起**(Kimi 的编程套餐只有一个全球地址)——
 * 留一个拨了不动的选择器,比不画更让人怀疑自己是不是拨错了。
 */
function DialsCard({
  spec,
  config,
  pending,
  onDials,
}: {
  /** 名册下发的档位(`ProviderInfo.dials`,经 `ProviderMode`)。`null` = 这家没有旋钮。 */
  spec: ProviderDialSpec | null
  config: ProviderConfig | undefined
  /** 这一坑的档位此刻在写吗。 */
  pending: boolean
  onDials: (apiMode: string, region: string) => void
}) {
  if (!spec) return null
  const stored = storedDialsOf(spec, config as unknown as Record<string, unknown> | undefined)
  const regionApplies = regionRowApplies(spec, stored.apiMode)

  return (
    <Card>
      <DialRow
        field={spec.apiMode}
        value={stored.apiMode}
        disabled={pending}
        onChange={(next) => onDials(next, stored.region)}
      />
      {spec.region && regionApplies && (
        <DialRow
          field={spec.region}
          value={stored.region}
          disabled={pending}
          onChange={(next) => onDials(stored.apiMode, next)}
        />
      )}
      {/* 风险说明。说的是**选错的代价**,不是功能介绍。 */}
      {spec.note && <p className={s.risk}>{spec.note}</p>}
    </Card>
  )
}

/**
 * **Base URL 那一格**(09-02 批 11,用户报障「baseurl 无法修改或者说很难找到改的地方」)。
 *
 * 从前这里是一行只读小字,理由写的是「技术参数,弱化处理」。弱化没错,**只读**错了 ——
 * 本机 Ollama / 代理 / 私有网关都要改它,而全壳唯一能改的地方只有自定义家的那个对话框。
 * 现在它是一格真字段:有标签、有缺省、有一颗保存钮 —— 仍然弱化(inline 档 + micro 附注),
 * 但一眼找得到。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 * ① 生命周期:草稿由 `stored` **播种一次**,`providerId` / `stored` 一变就重播
 *    (换坑不能把 A 家的地址带到 B 家;后端认下新值之后草稿也要跟上,否则
 *    「改了没有」的读数会一直亮着)。无订阅、无计时器 → 不需要 dispose。
 *    落点只有一种:详情列里的一张 `ui/Card`。
 * ② UI 生命状态:empty = 没存过(占位符显示缺省地址,附注写着「(默认)」);
 *    ready = 存过;error = 自定义家清空了这一格(那一形没有缺省可回);
 *    loading / 超量对一格 URL 不存在。
 * ③ UI 交互状态:输入框 rest/hover/focus 归 `ui/Input`;保存钮**没改过就禁**
 *    (不是「点了没反应」),忙态由 `ui/AsyncButton` 读 `settingsMutation`
 *    的 `baseUrl:<id>` 那一格 —— 与档位那颗是两格,互不禁(律③的粒度)。
 *
 * ── 手改与计费档位的关系:**档位永远赢**,并且当面说清 ────────────────────
 * 千问 / Kimi / 智谱三家的地址是**档位算出来的**(`dials.ts` 的 `baseUrlOf`),
 * 拨一次档位就连地址一起写。这一批**没有**改成「手改过就不覆盖」,理由是钱:
 * `dials.ts` 文件头那句原话 —— 只写档位不写地址,请求还是发去旧地址,
 * 那正是「以为选对了、其实还在扣钱」。让一个手打的旧地址在切档之后活下来,
 * 等于把那颗雷原样装回去。所以行为不变,改的是**知情**:这三家的附注里
 * 明写「再拨一次档位会覆盖它」。
 */
export function BaseUrlRow({
  providerId,
  dialOwned,
  custom,
  stored,
  fallback,
  onSave,
  pending,
  text,
  error,
}: {
  providerId: string
  /** 这家的地址由计费档位算出(名册下发了 `dials`)。 */
  dialOwned: boolean
  custom: boolean
  /** 这个空间此刻存着的那个(空串 = 没存过 = 用缺省)。 */
  stored: string
  /** 名册给的缺省。自定义家没有缺省 —— 那一格就是它自己。 */
  fallback: string
  onSave: (baseUrl: string) => void
  /** 保存钮的忙态读哪一格。缺席 = 旧页设置写路上 `baseUrl:<id>` 那一格。 */
  pending?: { readonly action: AsyncSource; readonly key: string }
  /**
   * 这一格的几句字。缺席 = 旧页那几句(「高级 · Base URL」一族,说明画在下面);新后端那一块面说「服务地址」,
   * 说明收进标签旁的「?」(`help`,10-26 文案规矩)。
   */
  text?: { readonly label: string; readonly help: string; readonly save: string; readonly required?: string }
  /** 上一次保存没成的原因(就地画在这一格下面);缺席 = 没有。 */
  error?: string
}) {
  const t = useT()
  const [draft, setDraft] = useState(stored)
  // 播种:换坑、或后端认下新值,草稿都要跟着走(理由见文件头 ①)。
  useEffect(() => {
    setDraft(stored)
  }, [providerId, stored])

  const trimmed = draft.trim()
  const empty = custom && !trimmed
  const dirty = trimmed !== stored.trim()

  // 一格说明最多一句(设计正本 provider-settings-rework §2):默认地址已经是输入框的
  // 占位符,这里只说「留空怎样」;档位算地址的三家说档位那一句 —— 它更要紧(钱)。
  const hint = text
    ? undefined
    : custom
      ? t('providers.customBaseUrlHint')
      : dialOwned
        ? t('providers.baseUrlDialOwned')
        : fallback
          ? t('providers.baseUrlDefaultIs')
          : undefined

  return (
    <Field
      layout="inline"
      label={text?.label ?? t('providers.baseUrl')}
      hint={hint}
      {...(text ? { help: text.help } : {})}
      error={empty ? (text?.required ?? t('providers.customBaseUrlRequired')) : error}
    >
      <BaseUrlInput
        value={draft}
        placeholder={fallback}
        invalid={empty || error !== undefined}
        onChange={setDraft}
        onCommit={() => {
          if (dirty && !empty) onSave(trimmed)
        }}
        onCancel={() => setDraft(stored)}
      />
      {/* 钮上写「保存」,**读屏软件听到的是「保存 Base URL」** —— 同一块面上
          还有密钥池那颗「保存」,只念两个字的话它们在读屏里是同一颗钮。
          可见文字仍是那句话的一部分(WCAG「名字里要含可见文字」)。 */}
      <AsyncButton variant="primary"
        size="sm"
        action={pending?.action ?? settingsMutation}
        pendingKey={pending?.key ?? settingsKey.baseUrl(providerId)}
        pendingLabel={t('common.saving')}
        aria-label={text?.save ?? t('providers.baseUrlSave')}
        disabled={!dirty || empty}
        onClick={() => onSave(trimmed)}
      >
        {t('providers.keySave')}
      </AsyncButton>
    </Field>
  )
}

/**
 * 输入框那一件。**单独一件是因为 hook 只能在组件里调**:`useFieldControlProps()`
 * 要在 `<Field>` 的 context 之内才拿得到 id 与 aria 关联(与 `CredentialPool.KeyInput`
 * / `WorkspaceOverview.RenameInput` 同一条理由)。
 *
 * ↵ / Esc 走 `ui/inline-edit` —— 同一组手势只许有一个产地。**两格与密钥行不同**,
 * 各有理由:
 *  · **不给 `controlId`** = 不自动聚焦。那件的自动聚焦是给「刚长出来的那一格」的;
 *    这一格是常驻的,开个面就把焦点抢到一个 URL 框上是骚扰。
 *  · **不开 `cancelOnBlur`**。这一格旁边站着一颗保存钮,而 `blur` 在 `click`
 *    之前到 —— 打开它等于让那颗钮永远点不到(判据全文在 inline-edit 文件头)。
 * 留下的正是这一格要的两条:↵ 存下、Esc 打回原样。
 */
function BaseUrlInput({
  value,
  placeholder,
  invalid,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string
  placeholder: string
  invalid: boolean
  onChange: (v: string) => void
  onCommit: () => void
  onCancel: () => void
}) {
  const field = useFieldControlProps()
  const edit = useInlineEdit({ onCommit, onCancel })
  return (
    <Input
      {...field}
      {...edit}
      size="sm"
      className={s.baseUrlInput}
      value={value}
      invalid={invalid}
      placeholder={placeholder}
      onValueChange={onChange}
      spellCheck={false}
      autoComplete="off"
    />
  )
}

function DialRow({
  field,
  value,
  disabled,
  onChange,
}: {
  field: ProviderDialField
  value: string
  disabled: boolean
  onChange: (next: string) => void
}) {
  return (
    <div className={s.dialRow}>
      <span className={s.dialLabel}>{field.label}</span>
      <Select
        size="sm"
        value={value}
        onChange={onChange}
        disabled={disabled}
        label={field.ariaLabel}
        options={field.options}
      />
    </div>
  )
}
