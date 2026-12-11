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
