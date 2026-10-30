import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert } from '../../components/icons'
import { useAsyncPending, useQuery } from '../../data/kernel'
import {
  settingKey,
  ENABLED_SETTING_KEY,
  type ExtensionCondition,
  type ExtensionRowFacts,
  type ExtensionsBackend,
} from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { focusElement } from '../../focus/target'
import { isMessageKey, resolveLang, useT, type TFn } from '../../i18n'
import { extensionDisplayName } from '../../data/extension-name'
import { useStageStore } from '../../stage/store'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { HelpTip } from '../../ui/HelpTip'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import { extensionPanelOf } from './extension-panels'
import { takeExtensionLink, useExtensionLink } from './extension-link'
import { Section } from './Section'
import { SettingsSchemaForm } from './SettingsSchemaForm'
import { settingsFieldsOf, type SchemaProperty, type SettingsFieldWords } from './settings-schema-fields'
import shared from './Settings.module.css'
import s from './ExtensionsPage.module.css'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/Alert'

/**
 * 设置页「扩展」(S4-c,新页;只有新后端有,页表那一行 `nextOnly`)。
 *
 * onething 的每样功能都是一只扩展。这一页列**功能那一类**(对话规则、工作区、上下文压缩、项目线程、自动标题、自动翻译、
 * 工具前审查、连接器、微信……);服务商那一类由扩展清单自述,归「模型服务」那一页,这里不再列一遍(判据在数据层,
 * `data/next/extensions-next.ts`)。
 *
 * ── 一行写什么 ────────────────────────────────────────────────────────────
 * 名字、**只在不正常时才写**的状态(先停一会儿 / 已停用 / 这台电脑上用不了 / 没在运行),以及 —— 只有自己那一节
 * 设置里带一格 `enabled` 的扩展才有的 —— 一只开关(新后端没有「停用整只扩展」的接口,所以开关是那一节设置自述的,不是名单)。
 * 名字先查字典(`extension.<id>.name`,内置扩展中英成对),字典里没有才用清单里的名字(装的扩展)。名字说不清它做什么的那几只,
 * 字典里还有一句 `extension.<id>.summary`,收进名字旁的「?」(10-26 文案规矩:解释不摆在界面上);名字已经说清的不配这一句。
 * 点一行进那只扩展的详情;开关与「重新启用」是行上自己的控件,不进详情。登记了自画面的扩展(连接器、网络代理 —— 它们在设置里
 * 各有一整页)行上不画开关,详情里给一颗去那一页的钮。
 *
 * 行的形:那颗「打开」钮铺满整行、垫在最底下(`.open`,绝对定位、自己没有字,读屏名是「打开「X」」),名字、「?」、状态、
 * 箭头、开关叠在它上面 —— 名字与箭头不收指针(点上去落到底下那颗钮),「?」与开关收。这样「?」能紧跟名字,又不是钮里套钮。
 *
 * ── 详情写什么 ────────────────────────────────────────────────────────────
 * 顶上:名字(节标,说明在节标旁的「?」)、「启用」与开关(同列表那一只)、不正常时那一句与后端原话、停用了就一颗「重新启用」。
 * 下面「设置」一节(这一节的设置是各工作区共用还是只管当前工作区,收进节标旁的「?」),三选一:
 * 登记了自画面(`extension-panels.tsx`)就画它;否则按 `settings.get` 交回的说明自动画**常用的几格**
 * (`SettingsSchemaForm`,哪几格画的判据在 `settings-schema-fields.ts`:有一句给人看的名字的才画,技术参数走缺省值);
 * 一格都没有时「没有要你设的」。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:设置页只有 form 一种落点;列表与详情是这一页里的两屏(本地一格 `openId`,离开这一页回来落在列表)。进详情:焦点送到
 * 「‹ 扩展」那颗钮上;回列表:焦点回到刚才点的那一行(`focus/target.focusElement`,不在业务面手写 `.focus()`)。列表与每一节设置
 * 的 query 寿命不是组件的,来回切不重拉、不闪;推送(`extension.health`、`settings.changed`)第一次取数时才订。
 * UI 生命状态:列表 —— 首载一句「正在读取」(不画空态,「没有」与「还没问到」是两件事)/ 空一句 / 列表 / 读不到时一行原话与
 * 「重试」,与旧行**并陈**(律②)/ 超量(三十只、名字很长)纵向长表,行里名字与说明单行截断;详情 —— 那一节设置首载时只画顶上那块,
 * 读不到时一行原话;那只扩展从表里没了(装的扩展被卸了)就回列表。
 * UI 交互状态:行 rest / hover(`--st-hover`)/ focus(全局环)/ active;开关乐观翻、按扩展忙(律③),失败回滚 + 通知;
 * 「重新启用」AsyncButton 自带忙态;表单一格的状态见 `SettingsSchemaForm` 文件头。
 */
export function ExtensionsPage() {
  const backend = extensionsBackend()
  const [openId, setOpenId] = useState<string | null>(null)
  /** 从哪一行进的详情(回来时焦点落回它)。 */
  const cameFrom = useRef<string | null>(null)
  const back = useCallback(() => setOpenId(null), [])
  const open = useCallback((id: string) => {
    cameFrom.current = id
    setOpenId(id)
  }, [])
  /* 别处深链进来(`extension-link.ts`):打开那只扩展的详情,读一次就清掉。 */
  const linked = useExtensionLink((st) => st.extension)
  useEffect(() => {
    if (linked === null) return
    const id = takeExtensionLink()
    if (id !== null) open(id)
  }, [linked, open])
  if (!backend) return null
  return openId ? (
    <ExtensionDetail backend={backend} id={openId} onBack={back} />
  ) : (
    <ExtensionList backend={backend} onOpen={open} focusId={cameFrom.current} />
  )
}

/* ── 字典 ──────────────────────────────────────────────────────────────── */

/** 字典里那只扩展的那一句说明(进「?」);名字已经说清的扩展没有这一句,答 undefined。 */
function summaryOf(t: TFn, id: string): string | undefined {
  const key = `extension.${id}.summary`
  return isMessageKey(key) ? t(key) : undefined
}

/** 表单一格的说法:字典(`extensionSetting.<节>.<键>`,说明在 `.help`)优先,装的扩展用 schema 自带的 `title` / `description`。 */
function fieldWordsOf(t: TFn, sectionId: string) {
  return (key: string, prop: SchemaProperty): SettingsFieldWords => {
    const base = `extensionSetting.${sectionId}.${key}`
    const option = (value: string) => {
      const optionKey = `${base}.${value}`
      return isMessageKey(optionKey) ? t(optionKey) : undefined
    }
    if (isMessageKey(base)) {
      const helpKey = `${base}.help`
      return { label: t(base), ...(isMessageKey(helpKey) ? { help: t(helpKey) } : {}), option }
    }
    if (typeof prop.title === 'string' && prop.title.trim()) {
      return { label: prop.title, ...(typeof prop.description === 'string' ? { help: prop.description } : {}), option }
    }
    return {}
  }
}

/* ── 状态那一句 ────────────────────────────────────────────────────────── */

interface ConditionWords {
  readonly text: string
  readonly tone: StatusDotTone
}

function conditionWords(t: TFn, condition: ExtensionCondition, timeOf: (ms: number) => string, now: number): ConditionWords | null {
  switch (condition.kind) {
    case 'ok':
      return null
    case 'paused':
      return {
        tone: 'warn',
        text: condition.until !== null && condition.until > now ? t('extensions.pausedUntil', { time: timeOf(condition.until) }) : t('extensions.pausedRetrying'),
      }
    case 'stopped':
      return { tone: 'bad', text: t('extensions.stopped') }
    case 'unavailable':
      return { tone: 'off', text: t('extensions.unavailable') }
    case 'notRunning':
      return { tone: 'off', text: t('extensions.notRunning') }
  }
}

function useTimeOf(): (ms: number) => string {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { hour: '2-digit', minute: '2-digit' })
    return (ms: number) => format.format(new Date(ms))
  }, [locale])
}

/* ── 列表 ──────────────────────────────────────────────────────────────── */

function ExtensionList({ backend, onOpen, focusId }: { backend: ExtensionsBackend; onOpen: (id: string) => void; focusId: string | null }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const rowsQuery = backend.rows(spaceId)
  const { data, phase, error, inflight } = useQuery(rowsQuery)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  useEffect(() => {
    void rowsQuery.ensure()
  }, [rowsQuery])
  /* 从详情回来:焦点落回刚才点的那一行(行要先画出来,所以跟着 data 走;只落一次)。 */
  const refocused = useRef(false)
  useEffect(() => {
    if (refocused.current || !focusId || !data) return
    refocused.current = true
    focusElement(buttons.current.get(focusId))
  }, [data, focusId])

  const rows = data ?? []
  return (
    <Section titleKey="settings.pageExtensions">
      {phase === 'initial' && !error ? (
        <div className={s.feedback} role="status">{t('extensions.loading')}</div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{t('extensions.loadFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <AlertAction>
            <Button size="xs" disabled={inflight} onClick={() => void rowsQuery.refetch()}>{t('extensions.retry')}</Button>
          </AlertAction>
        </Alert>
      ) : null}
      {data && rows.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyTitle>{t('extensions.empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : null}
      {rows.length > 0 ? (
        <ItemGroup data-testid="extensions-list">
          {rows.map((row) => (
            <ExtensionRow
              key={row.id}
              backend={backend}
              row={row}
              spaceId={spaceId}
              onOpen={() => onOpen(row.id)}
              buttonRef={(node) => {
                if (node) buttons.current.set(row.id, node)
                else buttons.current.delete(row.id)
              }}
            />
          ))}
        </ItemGroup>
      ) : null}
    </Section>
  )
}

function ExtensionRow({
  backend,
  row,
  spaceId,
  onOpen,
  buttonRef,
}: {
  backend: ExtensionsBackend
  row: ExtensionRowFacts
  spaceId: string
  onOpen: () => void
  buttonRef: (node: HTMLButtonElement | null) => void
}) {
  const t = useT()
  const timeOf = useTimeOf()
  const name = extensionDisplayName(t, row)
  const summary = summaryOf(t, row.id)
  const condition = conditionWords(t, row.condition, timeOf, Date.now())
  return (
    <Item
      variant="outline"
      size="sm"
      data-testid="extension-row"
      data-extension-id={row.id}
      data-extension-condition={row.condition.kind}
      onClick={onOpen}
      label={t('extensions.openOf', { name })}
      buttonRef={buttonRef}
      buttonTestId="extension-open"
    >
      <ItemContent>
        <ItemTitle>
          {name}
          {summary ? <HelpTip content={summary} /> : null}
        </ItemTitle>
        {condition ? (
          <ItemDescription>
            <span className={s.condition}>
              <StatusDot tone={condition.tone} size="sm" />
              <span className={s.conditionText}>{condition.text}</span>
            </span>
          </ItemDescription>
        ) : null}
      </ItemContent>
      <ItemActions>
        <RowControls backend={backend} row={row} name={name} spaceId={spaceId} />
        <ChevronRight className={s.chevron} strokeWidth={1.75} aria-hidden="true" />
      </ItemActions>
    </Item>
  )
}

/**
 * 行上 / 详情顶上的那几件:停用了就「重新启用」,有开关就开关。登记了自画面的扩展不画开关(它的开关归它自己那块面管,
 * `extension-panels.tsx` 文件头)。
 */
function RowControls({ backend, row, name, spaceId }: { backend: ExtensionsBackend; row: ExtensionRowFacts; name: string; spaceId: string }) {
  const t = useT()
  const toggling = useAsyncPending(backend.setEnabled, row.id)
  const enabled = extensionPanelOf(row.id) ? null : row.enabled
  if (row.condition.kind !== 'stopped' && enabled === null) return null
  return (
    <div className={s.controls}>
      {row.condition.kind === 'stopped' ? (
        <AsyncButton
          action={backend.reenable}
          pendingKey={row.id}
          pendingLabel={t('extensions.reenabling')}
          data-testid="extension-reenable"
          onClick={() => void backend.reenable.run(row.id)}
        >
          {t('extensions.reenable')}
        </AsyncButton>
      ) : null}
      {enabled !== null ? (
        <Switch
          label={t('extensions.toggleOf', { name })}
          checked={enabled}
          disabled={toggling}
          onChange={(enabled) =>
            void backend.setEnabled.run({
              id: row.id,
              enabled,
              viewSpaceId: spaceId,
              ...(row.settings?.scope === 'space' ? { spaceId } : {}),
            })
          }
        />
      ) : null}
    </div>
  )
}

/* ── 详情 ──────────────────────────────────────────────────────────────── */

function ExtensionDetail({ backend, id, onBack }: { backend: ExtensionsBackend; id: string; onBack: () => void }) {
  const t = useT()
  const timeOf = useTimeOf()
  const spaceId = useCurrentSpaceId()
  const rowsQuery = backend.rows(spaceId)
  const { data: rows } = useQuery(rowsQuery)
  const row = rows?.find((one) => one.id === id)
  const backRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void rowsQuery.ensure()
  }, [rowsQuery])
  /* 进详情:焦点送到「‹ 扩展」那颗钮上(点的那一行已经卸了,不送焦点就落到 body 上)。 */
  useEffect(() => {
    focusElement(backRef.current)
  }, [])
  /* 那只扩展从表里没了(装的扩展被卸了):回列表。 */
  useEffect(() => {
    if (rows && !row) onBack()
  }, [rows, row, onBack])

  if (!row) return null
  const name = extensionDisplayName(t, row)
  const summary = summaryOf(t, row.id)
  const condition = conditionWords(t, row.condition, timeOf, Date.now())
  const reason = row.condition.kind === 'ok' ? null : row.condition.reason
  const tier = row.tier === 'user' ? t('extensions.tierUser') : row.tier === 'dev' ? t('extensions.tierDev') : null
  const switchable = !extensionPanelOf(row.id) && row.enabled !== null
  const scopeHelp = !extensionPanelOf(row.id) && row.settings ? t(row.settings.scope === 'space' ? 'extensions.scopeSpace' : 'extensions.scopeGlobal') : undefined

  return (
    <div className={s.detail} data-testid="extension-detail" data-extension-id={row.id}>
      <div>
        <Button variant="ghost" ref={backRef} onClick={onBack} data-testid="extension-back">
          <ChevronLeft className={s.backIcon} strokeWidth={1.75} aria-hidden="true" />
          {t('settings.pageExtensions')}
        </Button>
      </div>
      <Section title={name} {...(summary ? { help: summary } : {})}>
        {switchable || tier || row.condition.kind === 'stopped' ? (
          <div className={shared.settingRow}>
            <div className={s.words}>
              {switchable ? <div className={shared.settingRowLabel}>{t('extensions.enable')}</div> : null}
              {tier ? <div className={shared.settingRowHint}>{tier}</div> : null}
            </div>
            <RowControls backend={backend} row={row} name={name} spaceId={spaceId} />
          </div>
        ) : null}
        {condition ? (
          <div className={s.feedback} role="status" data-testid="extension-condition">
            <StatusDot tone={condition.tone} size="sm" />
            <span>{reason ? `${condition.text} · ${t('extensions.lastReason', { reason })}` : condition.text}</span>
          </div>
        ) : null}
      </Section>
      <Section titleKey="extensions.settingsTitle" {...(scopeHelp ? { help: scopeHelp } : {})}>
        <ExtensionSettings backend={backend} row={row} spaceId={spaceId} />
      </Section>
    </div>
  )
}

/** 详情页「设置」那一节的身子:自画面 → 按说明画的表单 → 「没有要你设的」。 */
function ExtensionSettings({ backend, row, spaceId }: { backend: ExtensionsBackend; row: ExtensionRowFacts; spaceId: string }) {
  const t = useT()
  const panel = extensionPanelOf(row.id)
  if (panel) return <>{panel.render()}</>
  if (!row.settings) return <div className={shared.sectionNote}>{t('extensions.nothingToSet')}</div>
  return <SectionForm backend={backend} row={row} spaceId={spaceId} scope={row.settings.scope} />
}

function SectionForm({
  backend,
  row,
  spaceId,
  scope,
}: {
  backend: ExtensionsBackend
  row: ExtensionRowFacts
  spaceId: string
  scope: 'global' | 'space'
}) {
  const t = useT()
  const query = backend.section(row.id, spaceId)
  const { data, error } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const words = useMemo(() => fieldWordsOf(t, row.id), [t, row.id])
  const fields = useMemo(() => (data ? settingsFieldsOf(data.schema, words, [ENABLED_SETTING_KEY]) : []), [data, words])

  const commit = useCallback(
    async (key: string, value: unknown): Promise<string | undefined> => {
      const done = await backend.patchSetting.run({ id: row.id, key, value, viewSpaceId: spaceId, ...(scope === 'space' ? { spaceId } : {}) })
      return done === undefined ? backend.patchSetting.get().error : undefined
    },
    [backend, row.id, scope, spaceId],
  )

  if (error && !data) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('extensions.settingsLoadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
  if (!data) return null
  if (fields.length === 0) return <div className={shared.sectionNote}>{t('extensions.nothingToSet')}</div>
  return <SettingsSchemaForm fields={fields} value={data.value} source={backend.patchSetting} pendingKeyOf={(key) => settingKey(row.id, key)} commit={commit} />
}
