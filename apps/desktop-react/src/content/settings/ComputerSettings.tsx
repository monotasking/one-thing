import { useEffect, useId, useMemo, useState } from 'react'
import { X, Accessibility, AppWindow, Cpu, ExternalLink, MonitorPlay, MousePointer2, MousePointerClick, OctagonX, ScreenShare, Settings2, ShieldCheck, ShieldOff } from '../../components/icons'
import { COMPUTER_DRIVER_AUTO, type ComputerPermissionsView, type ComputerSettingsBackend, type ComputerSettingsView } from '../../data/computer-settings-backend'
import { computerSettingsBackend } from '../../data/computer-settings-source'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { useT, type TFn } from '../../i18n'
import { canRunClientActions, openSystemSettingsViaHost } from '../../platform/host'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Select } from '../../ui/Select'
import { YesNo } from './YesNo'
import { Kbd } from '../../ui/Kbd'
import { Switch } from '../../ui/Switch'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock, SettingsPage } from './SettingsPage'
import s from './SettingsLayout.module.css'

export function ComputerSettings() {
  const backend = computerSettingsBackend()
  return (
    <SettingsPage titleKey="settings.pageComputer">
      {backend ? <ComputerBody backend={backend} /> : null}
    </SettingsPage>
  )
}

const STOP_KEYS = ['⌘', '⇧', 'Esc'] as const

function ComputerBody({ backend }: { backend: ComputerSettingsBackend }) {
  const t = useT()
  const status = backend.status()
  const { data, error, phase, inflight } = useQuery(status)
  const permissionsQuery = backend.permissions()
  const permissions = useQuery(permissionsQuery)
  useEffect(() => {
    void status.ensure()
    void permissionsQuery.ensure()
    const recheck = () => void permissionsQuery.refetch()
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [status, permissionsQuery])
  if (!data) {
    if (error) return <LoadFailed title={t('computerSettings.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void status.refetch()} />
    return phase === 'initial' ? <p className={s.quiet} role="status">{t('computerSettings.loading')}</p> : null
  }
  const view = permissions.data
  const missing = view && view.grantee !== null && !view.problem ? missingOf(view) : []
  return (
    <div className={s.stack} data-testid="computer-settings">
      {data.enabled && permissions.error ? <LoadFailed title={t('computerSettings.permissionsFailed')} error={permissions.error} retryLabel={t('extensions.retry')} busy={permissions.inflight} onRetry={() => void permissionsQuery.refetch()} /> : null}
      {data.enabled && view && missing.length > 0 ? <AskPermissions backend={backend} view={view} /> : null}
      <RowGroup>
        <Row icon={MousePointerClick} label={t('computerSettings.enabled')} help={t('computerSettings.enabledHelp')}>
          <EnabledSwitch backend={backend} view={data} />
        </Row>
        <DriverRow backend={backend} view={data} />
        {data.enabled && view ? <PermissionsRow t={t} view={view} settled={missing.length === 0} /> : null}
        {data.enabled && view?.background === 'public' ? (
          <Row label={t('computerSettings.background')} note={t('computerSettings.backgroundPublicHelp')} data-testid="computer-background" />
        ) : null}
      </RowGroup>
      <SettingsBlock title={t('computerSettings.whileRunning')}>
        <RowGroup>
          {canRunClientActions() ? (
            <>
              <Row icon={AppWindow} label={t('computerSettings.miniWindow')}>
                <MiniWindowSwitch backend={backend} view={data} />
              </Row>
              <Row icon={MonitorPlay} label={t('computerSettings.liveView')} help={t('computerSettings.liveViewHelp')}>
                <FlagSwitch label={t('computerSettings.liveView')} checked={data.liveView} dormant={!data.enabled} mutation={backend.setLiveView} />
              </Row>
              <Row icon={MousePointer2} label={t('computerSettings.screenCursor')} help={t('computerSettings.screenCursorHelp')}>
                <FlagSwitch label={t('computerSettings.screenCursor')} checked={data.screenCursor} dormant={!data.enabled} mutation={backend.setScreenCursor} />
              </Row>
            </>
          ) : null}
          <Row icon={Settings2} label={t('computerSettings.allowSystemSettings')} help={t('computerSettings.allowSystemSettingsHelp')}>
            <AllowSystemSettingsSwitch backend={backend} view={data} />
          </Row>
          <Row icon={OctagonX} label={t('computerSettings.stopHotkey')}>
            <span className={s.keys}>{STOP_KEYS.map((key) => <Kbd key={key}>{key}</Kbd>)}</span>
          </Row>
        </RowGroup>
      </SettingsBlock>
      <NeverApps backend={backend} view={data} />
      <Granted backend={backend} view={data} />
      {data.conflicts.length > 0 ? (
        <RowGroup data-testid="computer-conflicts">
          {data.conflicts.map((line) => <Row key={line} label={<span className={s.warn}>{line}</span>} />)}
        </RowGroup>
      ) : null}
    </div>
  )
}

function EnabledSwitch({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const pending = useAsyncPending(backend.setEnabled)
  return <Switch label={t('computerSettings.enabled')} checked={view.enabled} disabled={pending} onChange={(enabled) => void backend.setEnabled.run(enabled)} />
}

function AllowSystemSettingsSwitch({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const pending = useAsyncPending(backend.setAllowSystemSettings)
  return <Switch label={t('computerSettings.allowSystemSettings')} checked={view.allowSystemSettings} disabled={pending} dormant={!view.enabled} onChange={(on) => void backend.setAllowSystemSettings.run(on)} />
}

function MiniWindowSwitch({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const pending = useAsyncPending(backend.setMiniWindow)
  return <Switch label={t('computerSettings.miniWindow')} checked={view.miniWindow} disabled={pending} dormant={!view.enabled} onChange={(on) => void backend.setMiniWindow.run(on)} />
}

function FlagSwitch({ label, checked, dormant, mutation }: { label: string; checked: boolean; dormant: boolean; mutation: ComputerSettingsBackend['setLiveView'] }) {
  const pending = useAsyncPending(mutation)
  return <Switch label={label} checked={checked} disabled={pending} dormant={dormant} onChange={(on) => void mutation.run(on)} />
}

export function driverInUse(view: ComputerSettingsView): string | null {
  if (view.driver !== COMPUTER_DRIVER_AUTO) return view.drivers.some((one) => one.id === view.driver && one.available) ? view.driver : null
  return view.drivers.find((one) => one.available)?.id ?? null
}

function DriverRow({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const pending = useAsyncPending(backend.setDriver)
  const using = driverInUse(view)
  const usingName = view.drivers.find((one) => one.id === using)?.name
  const options = useMemo(() => {
    const listed = [
      { value: COMPUTER_DRIVER_AUTO, label: t('computerSettings.driverAuto'), description: t('computerSettings.driverAutoHow') },
      ...view.drivers.map((one) => ({
        value: one.id,
        label: one.name,
        disabled: !one.available,
        ...(one.available ? {} : { description: one.reason ?? t('computerSettings.driverMissing') }),
      })),
    ]
    return listed.some((one) => one.value === view.driver) ? listed : [...listed, { value: view.driver, label: view.driver }]
  }, [t, view.driver, view.drivers])
  const auto = view.driver === COMPUTER_DRIVER_AUTO
  return (
    <Row
      icon={Cpu}
      label={t('computerSettings.driver')}
      note={using === null ? <span className={s.warn} data-testid="computer-driver-none">{t(auto ? 'computerSettings.noDriver' : 'computerSettings.pickedUnavailable')}</span> : null}
    >
      <Select
        label={t('computerSettings.driver')}
        value={view.driver}
        disabled={pending || !view.enabled}
        options={options}
        valueText={auto ? (usingName ? t('computerSettings.driverAutoUsing', { name: usingName }) : t('computerSettings.driverAuto')) : view.drivers.find((one) => one.id === view.driver)?.name ?? view.driver}
        onChange={(driver) => void backend.setDriver.run(driver)}
      />
    </Row>
  )
}

type Pane = 'accessibility' | 'screenRecording'

const PANES: readonly Pane[] = ['accessibility', 'screenRecording']

const PANE_ICONS = { accessibility: Accessibility, screenRecording: ScreenShare }

const missingOf = (view: ComputerPermissionsView): readonly Pane[] => PANES.filter((pane) => view[pane] !== true)

function PermissionsRow({ t, view, settled }: { t: TFn; view: ComputerPermissionsView; settled: boolean }) {
  if (view.problem) {
    return <Row icon={ShieldCheck} label={t('computerSettings.permissions')} noteTone="danger" note={t('computerSettings.permissionsProblem', { driver: view.driverName, problem: view.problem })} />
  }
  if (view.grantee === null) {
    return <Row icon={ShieldCheck} label={t('computerSettings.permissions')} data-testid="computer-permissions-self"><span className={s.value}>{t('computerSettings.permissionsByDriver', { driver: view.driverName })}</span></Row>
  }
  if (!settled) return null
  return <Row icon={ShieldCheck} label={t('computerSettings.permissions')} data-testid="computer-permissions-ok"><YesNo is="yes" label={t('computerSettings.allAllowed')} /></Row>
}

function AskPermissions({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerPermissionsView }) {
  const t = useT()
  const canOpen = canRunClientActions()
  const requesting = useAsyncPending(backend.requestPermissions)
  const refused = PANES.filter((pane) => view[pane] === false).length
  const restart = view.screenRecording !== true ? t('computerSettings.restartAfter') : ''
  return (
    <SettingsBlock
      title={refused > 0 ? t('computerSettings.missing', { count: refused }) : t('computerSettings.permissions')}
      help={`${t(view.canRequest ? 'computerSettings.missingHow' : 'computerSettings.grantee', { app: view.grantee ?? '' })}${restart}`}
      actions={view.canRequest ? (
        <Button variant="primary" disabled={requesting} data-testid="computer-permissions-request" onClick={() => void backend.requestPermissions.run()}>{t(requesting ? 'computerSettings.requesting' : 'computerSettings.requestButton')}</Button>
      ) : null}
    >
      <RowGroup data-testid="computer-permissions">
        {PANES.map((pane) => (
          <Row key={pane} icon={PANE_ICONS[pane]} label={t(`computerSettings.${pane}`)} data-testid="computer-permission" data-pane={pane} data-granted={view[pane] === null ? 'unknown' : String(view[pane])}>
            <YesNo
              is={view[pane] === true ? 'yes' : view[pane] === false ? 'no' : 'unknown'}
              label={t(view[pane] === true ? 'computerSettings.allowed' : view[pane] === false ? 'computerSettings.notAllowed' : 'computerSettings.unknown')}
            />
            {canOpen && view[pane] !== true ? <IconButton icon={ExternalLink} label={t('computerSettings.openSystemSettings')} onClick={() => void openSystemSettingsViaHost(pane)} /> : null}
          </Row>
        ))}
      </RowGroup>
    </SettingsBlock>
  )
}

function Granted({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  if (view.granted.length === 0) {
    return (
      <RowGroup data-testid="computer-granted">
        <Row icon={ShieldCheck} label={t('computerSettings.granted.title')}><span className={s.none} data-testid="computer-granted-empty">{t('settings.noneYet')}</span></Row>
      </RowGroup>
    )
  }
  return (
    <SettingsBlock title={t('computerSettings.granted.title')}>
      <RowGroup data-testid="computer-granted">
        {view.granted.map((one) => <GrantedRow key={one.app} backend={backend} app={one.app} act={one.act} />)}
      </RowGroup>
    </SettingsBlock>
  )
}

function GrantedRow({ backend, app, act }: { backend: ComputerSettingsBackend; app: string; act: boolean }) {
  const t = useT()
  const removing = useAsyncPending(backend.revoke, app)
  return (
    <Row label={app} note={t(act ? 'computerSettings.granted.act' : 'computerSettings.granted.view')} data-testid="computer-granted-app" data-app={app}>
      <IconButton icon={X} size="sm" label={t('computerSettings.granted.revoke', { app })} disabled={removing} onClick={() => void backend.revoke.run(app)} />
    </Row>
  )
}

/** 名单里已有这个名字(不分大小写)。 */
export function neverListHas(list: readonly string[], name: string): boolean {
  const key = name.trim().toLowerCase()
  return list.some((one) => one.trim().toLowerCase() === key)
}

/** 你自己的「不许操控」名单(第四期):输入显示名或 bundle id(下拉里有驱动列得出的 app),回车或按「加入」;每一行能删。 */
function NeverApps({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const [draft, setDraft] = useState('')
  const listId = useId()
  const appsQuery = backend.apps()
  const { data: apps } = useQuery(appsQuery)
  useEffect(() => {
    void appsQuery.ensure()
  }, [appsQuery])
  const pending = useAsyncPending(backend.setNeverApps)
  const name = draft.trim()
  const canAdd = name !== '' && !neverListHas(view.neverApps, name) && !pending
  const add = () => {
    if (!canAdd) return
    void backend.setNeverApps.run([...view.neverApps, name])
    setDraft('')
  }
  const remove = (app: string) => { void backend.setNeverApps.run(view.neverApps.filter((one) => one !== app)) }
  const choices = (apps ?? []).filter((one) => !neverListHas(view.neverApps, one.name))
  return (
    <SettingsBlock title={t('computerSettings.never.title')} help={t('computerSettings.never.help')} testId="computer-never">
      <RowGroup>
        <Row icon={ShieldOff} label={t('computerSettings.never.add')}>
          <Input
            size="sm"
            value={draft}
            onValueChange={setDraft}
            placeholder={t('computerSettings.never.placeholder')}
            aria-label={t('computerSettings.never.add')}
            list={listId}
            data-testid="computer-never-input"
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add() } }}
          />
          <datalist id={listId}>
            {choices.map((one) => <option key={`${one.name}\u0000${one.bundleId ?? ''}`} value={one.name}>{one.bundleId ?? ''}</option>)}
          </datalist>
          <Button size="xs" disabled={!canAdd} data-testid="computer-never-add" onClick={add}>{t('computerSettings.never.addButton')}</Button>
        </Row>
        {view.neverApps.length === 0 ? <Row label={<span className={s.none} data-testid="computer-never-empty">{t('computerSettings.never.empty')}</span>} /> : null}
        {view.neverApps.map((app) => (
          <Row key={app} label={app} data-testid="computer-never-app" data-app={app}>
            <IconButton icon={X} size="sm" label={t('computerSettings.never.remove', { app })} disabled={pending} onClick={() => remove(app)} />
          </Row>
        ))}
      </RowGroup>
    </SettingsBlock>
  )
}
