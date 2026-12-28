import { useEffect, useMemo, type ReactNode } from 'react'
import { X, MessageCircleQuestion, Plug, Terminal } from '../../components/icons'
import { useStageStore } from '../../stage/store'
import { AsyncButton } from '../../ui/AsyncButton'
import { IconButton } from '../../ui/IconButton'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Switch } from '../../ui/Switch'
import { PathText } from '../../ui/PathText'
import { Row, RowGroup } from '../../ui/RowGroup'
import { useHomeDir } from '../../data/home-dir'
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
import { LoadFailed } from './LoadFailed'
import { SettingsBlock, SettingsPage } from './SettingsPage'
import shared from './SettingsLayout.module.css'
import s from './PermissionGrants.module.css'

export function PermissionGrants() {
  const backend = permissionGrantsBackend()
  return (
    <SettingsPage titleKey="settings.pagePermissions">
      <div className={s.sections}>
        {backend.appGrants ? <AppGrantsSection /> : null}
        {backend.rules ? <NewSessionsSection slot={backend.rules} /> : null}
        {backend.rules ? <CommandRulesSection slot={backend.rules} /> : null}
        {backend.autoConnectors ? <AutoConnectorsSection slot={backend.autoConnectors} /> : null}
      </div>
    </SettingsPage>
  )
}


function AppGrantsSection() {
  const t = useT()
  const locale = useStageStore((st) => st.locale)
  const { data, error, phase } = useQuery(permissionGrantsQuery)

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
      
      {error ? <div className={s.empty}>{`${t('permissions.loadFailed')} · ${error}`}</div> : null}
      {groups.length === 0 ? (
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


function NewSessionsSection({ slot }: { slot: PermissionRulesSlot }) {
  const t = useT()
  const { data } = useQuery(slot.query)
  const saving = useAsyncPending(slot.setDefaultYolo, 'defaultYolo')
  return (
    <RowGroup>
      <Row icon={MessageCircleQuestion} label={t('permissions.newSessions')} help={t('permissions.newSessionsHelp')}>
        <Switch
          label={t('permissions.newSessions')}
          checked={data?.defaultYolo ?? false}
          disabled={!data || saving}
          onChange={(on) => void slot.setDefaultYolo.run(on)}
        />
      </Row>
    </RowGroup>
  )
}

function CommandRulesSection({ slot }: { slot: PermissionRulesSlot }) {
  const t = useT()
  const { data, error, inflight } = useQuery(slot.query)
  const home = useHomeDir()
  useEffect(() => {
    void slot.query.ensure()
  }, [slot])
  const groups = data?.commandRules ?? []
  if (data && !error && groups.length === 0) {
    return (
      <RowGroup data-testid="command-rules">
        <Row icon={Terminal} label={t('permissions.commandsTitle')} help={t('permissions.commandsHelp')}><span className={shared.none}>{t('settings.noneYet')}</span></Row>
      </RowGroup>
    )
  }
  return (
    <SettingsBlock title={t('permissions.commandsTitle')} help={t('permissions.commandsHelp')}>
      {error ? <LoadFailed title={t('permissions.rulesLoadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void slot.query.refetch()} /> : null}
      {data ? (
        <RowGroup data-testid="command-rules">
          {groups.map((group) => <CommandRuleGroupView key={group.workdir} t={t} group={group} slot={slot} home={home} />)}
        </RowGroup>
      ) : null}
    </SettingsBlock>
  )
}

function CommandRuleGroupView({ t, group, slot, home }: { t: TFn; group: CommandRuleGroup; slot: PermissionRulesSlot; home: ReturnType<typeof useHomeDir> }) {
  return (
    <div className={`${shared.tokensBox} ${shared.form}`} data-testid="command-rule-group" data-workdir={group.workdir}>
      <PathText path={group.workdir} home={home} />
      <div className={shared.tokens}>
        {group.classes.map((cls) => <CommandRule key={cls} t={t} slot={slot} workdir={group.workdir} cls={cls} />)}
      </div>
    </div>
  )
}

function CommandRule({ t, slot, workdir, cls }: { t: TFn; slot: PermissionRulesSlot; workdir: string; cls: string }) {
  const removing = useAsyncPending(slot.removeRule, commandRuleKey(workdir, cls))
  return (
    <span className={shared.token} data-command-rule={cls}>
      {cls}
      <IconButton
        icon={X}
        size="xs"
        label={t('permissions.ruleRemoveOf', { what: cls })}
        disabled={removing}
        testId="command-rule-remove"
        onClick={() => void slot.removeRule.run({ workdir, cls })}
      />
    </span>
  )
}

function AutoConnectorsSection({ slot }: { slot: AutoConnectorsSlot }) {
  const t = useT()
  const { data, error, inflight } = useQuery(slot.query)
  useEffect(() => {
    void slot.query.ensure()
  }, [slot])
  if (data && !error && data.length === 0) {
    return (
      <RowGroup>
        <Row icon={Plug} label={t('permissions.connectorsTitle')}><span className={shared.none}>{t('settings.noneYet')}</span></Row>
      </RowGroup>
    )
  }
  return (
    <SettingsBlock title={t('permissions.connectorsTitle')}>
      {error ? <LoadFailed title={t('permissions.rulesLoadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void slot.query.refetch()} /> : null}
      {data ? (
        <RowGroup>
          {data.map((row) => (
            <Row key={row.id} label={row.name} data-testid="auto-connector" data-connector-id={row.id}>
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
            </Row>
          ))}
        </RowGroup>
      ) : null}
    </SettingsBlock>
  )
}
