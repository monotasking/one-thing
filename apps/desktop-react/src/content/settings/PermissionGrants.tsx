import { useEffect, useMemo, type ReactNode } from 'react'
import { useStageStore } from '../../stage/store'
import { AsyncButton } from '../../ui/AsyncButton'
import { HelpTip } from '../../ui/HelpTip'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { splitPath } from '../../ui/PathText'
import { useAsyncPending, useQuery } from '../../data/kernel'
import {
  commandRuleKey,
  type AutoConnectorsSlot,
  type CommandRuleGroup,
  type PermissionRulesSlot,
} from '../../data/permission-grants-backend'
import {
  groupGrantsByApp,
  permissionGrantsBackend,
  permissionGrantsQuery,
  revokeAppGrantsMutation,
  revokeAppKey,
  revokeGrantMutation,
  revokeKey,
  type PermissionGrantGroup,
} from '../../data/permission-grants-source'
import { effectLabel, resourceLine } from '../permission/effect-label'
import { resolveLang, useT, type TFn } from '../../i18n'
import type { PermissionGrantProjection } from '@shared/ipc/permission-grants'
import { Section } from './Section'
import shared from './Settings.module.css'
import s from './PermissionGrants.module.css'

/**
 * 设置页「已授权」那一页(应用级许可 · 壳半边,2026-09-10;后端半边 a50d4f99。S4-c 起按节画)。
 *
 * ── 它属于哪个领域 ────────────────────────────────────────────────────────
 * 这一页的分区判据是「**用户想改的是哪件事**」(`SettingsMock.tsx` 文件头)。
 * 这一页想改的是「这台机器替我记住了什么、我要把哪一条收回来」—— 一件自成一格
 * 的事,与语言 / Dock / 打开方式 / 快捷键都不是同一件,所以它单独一页。
 *
 * ── 哪几节由数据层那一套实现自述(S4-c)───────────────────────────────────
 * 两套后端记下的不是同一种东西(接缝 `data/permission-grants-backend.ts`),这里不认识哪一套,只问「这一格在不在」:
 *  · `appGrants`(旧后端)→ 一节「已授权」:应用级许可按应用分组、逐条撤 —— 与改版前逐字同一份 DOM;
 *  · `rules`(新后端)→ 两节:「放过的命令」(按工作目录分组,组头写目录名、全路径进 Tooltip,每条能删)
 *    与「新会话」(一只开关:新会话直接动手、不先问);
 *  · `autoConnectors`(新后端,装着连接器时)→ 一节「不问就用的连接器」,每台一颗「改回先问」。
 *
 * ── 分组按 `app`,一个应用可能好几条(旧后端那一节)────────────────────────
 * a50d4f99 留账原话:一个应用不是一条 grant,而是 `scheme × 效果类` 若干条 ——
 * 用户点一次「始终允许」只覆盖当前这一类,换一类再弹。所以组头是应用名、组里
 * 逐条列效果类;整应用一键撤 = **逐条 revoke**(后端没有批量口,壳不假装有)。
 * `app` 缺席的那些不是一个叫「其他」的应用,是压根不属于应用级的许可(一条具体
 * 路径 / 一个工具名 / 一串命令),它们由「单条许可」那一节领着 —— 判据与分组
 * 一起写在 `groupGrantsByApp` 上。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:设置页只有 form 一种落点;挂载即 `ensure()` 各节的 query(幂等,反复挂载不反复打请求),卸载什么都不清
 * (query 的寿命不是组件的,回来不闪);新后端那几只 query 第一次取数时才订 `settings.changed`。
 * UI 生命状态(每节各自一份):首载(`phase==='initial'`)只画说明、不画空态 —— 「还没有」与「还没问到」是两件事;
 * 空 → 一句空态;有 → 分组列表;读不到 → 错误一行与旧内容**并陈**(律②);超量(一个工作目录几十条、几十个目录)→
 * 纵向长表不折叠,行是结构行只截断不换行。
 * UI 交互状态:删 / 撤 / 改回先问 → 乐观摘掉那一行、按格忙(`AsyncButton` 的 `pendingKey`,律③),失败回滚 + 一条通知
 * (后端原话);开关 → 乐观翻,写着的时候禁灰;rest / hover / focus 由 `ui/` 件自己画。
 */
export function PermissionGrants() {
  const backend = permissionGrantsBackend()
  return (
    <>
      {backend.appGrants ? <AppGrantsSection /> : null}
      {backend.rules ? <CommandRulesSection slot={backend.rules} /> : null}
      {backend.autoConnectors ? <AutoConnectorsSection slot={backend.autoConnectors} /> : null}
      {backend.rules ? <NewSessionsSection slot={backend.rules} /> : null}
    </>
  )
}

/* ── 旧后端:应用级许可 ──────────────────────────────────────────────────── */

/**
 *  三律在这一节的落点:
 *  · 律①:撤销**就地更新**(mutation 的 `optimistic` 摘掉那一行),写完
 *    `invalidate()` 后台对账 —— 没有「清空 → 骨架 → 重灌」;
 *  · 律②:重拉期间旧行留在屏上(kernel 的 keep-previous 是性质不是选项),
 *    骨架只在**从来没有过内容**时画,而这一节的「从来没有」就是那句空态;
 *  · 律③:忙态**逐格** —— `AsyncButton` 的 `pendingKey` 按 grant id 取,撤一条
 *    不会把这一节的其余钮一起禁灰(粒度病)。
 */
function AppGrantsSection() {
  const t = useT()
  const locale = useStageStore((st) => st.locale)
  const { data, error, phase } = useQuery(permissionGrantsQuery)

  // 「确保问过一次」。`ensure` 幂等 —— 这一节反复挂载不会反复打请求。
  useEffect(() => {
    void permissionGrantsQuery.ensure()
  }, [])

  const groups = useMemo(() => groupGrantsByApp(data ?? []), [data])
  const dateOf = useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { dateStyle: 'short' })
    return (ms: number) => format.format(new Date(ms))
  }, [locale])

  return (
    <Section titleKey="settings.sectionPermissions">
      <div className={s.empty}>{t('permissions.hint')}</div>
      {/* 错误与旧数据**并陈**(律②):拉不到不抹掉屏上已有的那几行。 */}
      {error ? <div className={s.empty}>{`${t('permissions.loadFailed')} · ${error}`}</div> : null}
      {groups.length === 0 ? (
        // 首载还没回来时不画空态 —— 「还没有记下任何许可」与「还没问到」是两件事。
        phase === 'initial' ? null : <div className={s.empty}>{t('permissions.empty')}</div>
      ) : (
        <div className={s.groups}>
          {groups.map((group) => (
            <GrantGroup
              key={group.app ?? '\u0000loose'}
              t={t}
              group={group}
              dateOf={dateOf}
            />
          ))}
        </div>
      )}
    </Section>
  )
}

/**
 * 一组的框:组头(名字 + 右端可选的一颗钮)+ 一摞行。旧后端按应用分组、新后端按工作目录分组,**同一个框**。
 * 组头**不挂计数徽**(壳规范的计数禁令)。
 */
function GroupFrame({ name, action, children }: { name: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.group}>
      <div className={s.grantHead}>
        {name}
        {action}
      </div>
      <ItemGroup>{children}</ItemGroup>
    </section>
  )
}

function GrantGroup({
  t,
  group,
  dateOf,
}: {
  t: TFn
  group: PermissionGrantGroup
  dateOf: (ms: number) => string
}) {
  const app = group.app
  return (
    <GroupFrame
      name={<div className={s.groupName}>{app ?? t('permissions.ungrouped')}</div>}
      action={
        /*
         * 整应用一键撤。**散条那一摞没有这颗钮** —— 那一摞不是一个应用,
         * 「全部撤销」在它身上说的是「撤掉所有零散许可」,而那是一个用户没
         * 表达过的意图。
         */
        app ? (
          <AsyncButton
            action={revokeAppGrantsMutation}
            pendingKey={revokeAppKey(app)}
            pendingLabel={t('permissions.revoking')}
            aria-label={t('permissions.revokeAppOf', { app })}
            onClick={() =>
              void revokeAppGrantsMutation.run({
                app,
                ids: group.grants.map((grant) => grant.id),
              })
            }
          >
            {t('permissions.revokeApp')}
          </AsyncButton>
        ) : undefined
      }
    >
      {group.grants.map((grant) => (
        <GrantRow key={grant.id} t={t} grant={grant} dateOf={dateOf} />
      ))}
    </GroupFrame>
  )
}

function GrantRow({
  t,
  grant,
  dateOf,
}: {
  t: TFn
  grant: PermissionGrantProjection
  dateOf: (ms: number) => string
}) {
  const effect = effectLabel(t, grant.type)
  const resource = resourceLine(grant.pattern)
  const scope = t(grant.scope === 'session' ? 'permissions.scopeSession' : 'permissions.scopeWorkspace')
  return (
    <Item variant="outline" size="sm" data-grant-id={grant.id}>
      <ItemContent>
        <ItemTitle>{effect}</ItemTitle>
        <ItemDescription className={s.resource}>{resource}</ItemDescription>
      </ItemContent>
      <ItemContent>
        <ItemDescription className={s.meta}>{`${scope} · ${dateOf(grant.createdAt)}`}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <AsyncButton
          action={revokeGrantMutation}
          // 逐格忙态(律③):撤这一条不禁掉别的行。
          pendingKey={revokeKey(grant.id)}
          pendingLabel={t('permissions.revoking')}
          aria-label={t('permissions.revokeOne', { what: `${effect} ${resource}`.trim() })}
          onClick={() => void revokeGrantMutation.run(grant.id)}
        >
          {t('permissions.revoke')}
        </AsyncButton>
      </ItemActions>
    </Item>
  )
}

/* ── 新后端:放过的命令 ──────────────────────────────────────────────────── */

function CommandRulesSection({ slot }: { slot: PermissionRulesSlot }) {
  const t = useT()
  const { data, error, phase } = useQuery(slot.query)
  useEffect(() => {
    void slot.query.ensure()
  }, [slot])
  const groups = data?.commandRules ?? []
  return (
    <Section titleKey="permissions.commandsTitle" help={t('permissions.commandsHelp')}>
      {error ? <div className={s.empty}>{`${t('permissions.rulesLoadFailed')} · ${error}`}</div> : null}
      {groups.length === 0 ? (
        phase === 'initial' ? null : <div className={s.empty}>{t('permissions.commandsEmpty')}</div>
      ) : (
        <div className={s.groups} data-testid="command-rules">
          {groups.map((group) => (
            <CommandRuleGroupView key={group.workdir} t={t} group={group} slot={slot} />
          ))}
        </div>
      )}
    </Section>
  )
}

function CommandRuleGroupView({ t, group, slot }: { t: TFn; group: CommandRuleGroup; slot: PermissionRulesSlot }) {
  const dirName = splitPath(group.workdir).name || group.workdir
  return (
    <GroupFrame
      name={
        <Tooltip content={group.workdir}>
          <div className={s.groupName} data-testid="command-rule-group" data-workdir={group.workdir}>
            {dirName}
          </div>
        </Tooltip>
      }
    >
      {group.classes.map((cls) => (
        <Item key={cls} variant="outline" size="sm" data-command-rule={cls}>
          <ItemContent>
            <ItemTitle className={s.command}>{cls}</ItemTitle>
          </ItemContent>
          <ItemActions>
            <AsyncButton
              action={slot.removeRule}
              pendingKey={commandRuleKey(group.workdir, cls)}
              pendingLabel={t('permissions.revoking')}
              aria-label={t('permissions.ruleRemoveOf', { what: cls, dir: group.workdir })}
              data-testid="command-rule-remove"
              onClick={() => void slot.removeRule.run({ workdir: group.workdir, cls })}
            >
              {t('permissions.ruleRemove')}
            </AsyncButton>
          </ItemActions>
        </Item>
      ))}
    </GroupFrame>
  )
}

/* ── 新后端:不问就用的连接器 ────────────────────────────────────────────── */

function AutoConnectorsSection({ slot }: { slot: AutoConnectorsSlot }) {
  const t = useT()
  const { data, error, phase } = useQuery(slot.query)
  useEffect(() => {
    void slot.query.ensure()
  }, [slot])
  const rows = data ?? []
  return (
    <Section titleKey="permissions.connectorsTitle">
      {error ? <div className={s.empty}>{`${t('permissions.rulesLoadFailed')} · ${error}`}</div> : null}
      {rows.length === 0 ? (
        phase === 'initial' ? null : <div className={s.empty}>{t('permissions.connectorsEmpty')}</div>
      ) : (
        <ItemGroup>
          {rows.map((row) => (
            <Item key={row.id} variant="outline" size="sm" data-testid="auto-connector" data-connector-id={row.id}>
              <ItemContent>
                <ItemTitle>{row.name}</ItemTitle>
              </ItemContent>
              <ItemActions>
                <AsyncButton
                  action={slot.askAgain}
                  pendingKey={row.id}
                  pendingLabel={t('permissions.saving')}
                  aria-label={t('permissions.askAgainOf', { name: row.name })}
                  data-testid="auto-connector-ask"
                  onClick={() => void slot.askAgain.run(row.id)}
                >
                  {t('permissions.askAgain')}
                </AsyncButton>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
    </Section>
  )
}

/* ── 新后端:新会话 ──────────────────────────────────────────────────────── */

function NewSessionsSection({ slot }: { slot: PermissionRulesSlot }) {
  const t = useT()
  const { data } = useQuery(slot.query)
  const saving = useAsyncPending(slot.setDefaultYolo, 'defaultYolo')
  return (
    <Section titleKey="permissions.newSessionsTitle">
      <div className={shared.settingRow}>
        <div className={s.text}>
          <div className={`${shared.settingRowLabel} ${shared.withHelp}`}>
            {t('permissions.defaultYolo')}
            <HelpTip content={t('permissions.defaultYoloHelp')} />
          </div>
        </div>
        <Switch
          label={t('permissions.defaultYolo')}
          checked={data?.defaultYolo ?? false}
          disabled={!data || saving}
          onChange={(on) => void slot.setDefaultYolo.run(on)}
        />
      </div>
    </Section>
  )
}
