import { useEffect, useId, useMemo, useState } from 'react'
import { X } from '../../components/icons'
import { COMPUTER_DRIVER_AUTO, type ComputerPermissionsView, type ComputerSettingsBackend, type ComputerSettingsView } from '../../data/computer-settings-backend'
import { computerSettingsBackend } from '../../data/computer-settings-source'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { useT, type TFn } from '../../i18n'
import { canRunClientActions, openSystemSettingsViaHost } from '../../platform/host'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Row, RowEmpty, RowGroup } from '../../ui/RowGroup'
import { Select } from '../../ui/Select'
import { StatusDot } from '../../ui/StatusDot'
import { Switch } from '../../ui/Switch'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock, SettingsPage } from './SettingsPage'
import s from './SettingsLayout.module.css'

/**
 * 设置页「电脑操控」(computer use 第三期):开关、选驱动(自动或指定一家,每家的检测结果)、
 * 此刻会用的那家要的两项系统权限(辅助功能、屏幕录制,带去系统设置的按钮)、系统设置放行、
 * 「以后不再问」的 app(可撤销)、你自己的「不许操控」名单(第四期,能加能删)、与 mcp.servers 的冲突提示。只在新后端上有。
 */
export function ComputerSettings() {
  const backend = computerSettingsBackend()
  return (
    <SettingsPage titleKey="settings.pageComputer">
      {backend ? <ComputerBody backend={backend} /> : null}
    </SettingsPage>
  )
}

function ComputerBody({ backend }: { backend: ComputerSettingsBackend }) {
  const t = useT()
  const status = backend.status()
  const { data, error, phase, inflight } = useQuery(status)
  useEffect(() => {
    void status.ensure()
  }, [status])
  if (!data) {
    if (error) return <LoadFailed title={t('computerSettings.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void status.refetch()} />
    return phase === 'initial' ? <p className={s.quiet} role="status">{t('computerSettings.loading')}</p> : null
  }
  return (
    <div className={s.stack} data-testid="computer-settings">
      <RowGroup>
        <Row label={t('computerSettings.enabled')} help={t('computerSettings.enabledHelp')}>
          <EnabledSwitch backend={backend} view={data} />
        </Row>
      </RowGroup>
      <Drivers backend={backend} view={data} />
      <Permissions backend={backend} />
      {canRunClientActions() ? (
        <SettingsBlock title={t('computerSettings.visible')}>
          <RowGroup>
            <Row label={t('computerSettings.miniWindow')} help={t('computerSettings.miniWindowHelp')}>
              <MiniWindowSwitch backend={backend} view={data} />
            </Row>
            <Row label={t('computerSettings.liveView')} help={t('computerSettings.liveViewHelp')}>
              <FlagSwitch label={t('computerSettings.liveView')} checked={data.liveView} mutation={backend.setLiveView} />
            </Row>
            <Row label={t('computerSettings.screenCursor')} help={t('computerSettings.screenCursorHelp')}>
              <FlagSwitch label={t('computerSettings.screenCursor')} checked={data.screenCursor} mutation={backend.setScreenCursor} />
            </Row>
          </RowGroup>
        </SettingsBlock>
      ) : null}
      <SettingsBlock title={t('computerSettings.safety')}>
        <RowGroup>
          <Row label={t('computerSettings.allowSystemSettings')} help={t('computerSettings.allowSystemSettingsHelp')}>
            <AllowSystemSettingsSwitch backend={backend} view={data} />
          </Row>
          <Row label={t('computerSettings.stopHotkey')} help={t('computerSettings.stopHotkeyHelp')}>
            <span className={s.value}>⌘⇧Esc</span>
          </Row>
        </RowGroup>
      </SettingsBlock>
      <NeverApps backend={backend} view={data} />
      <Granted backend={backend} view={data} />
      {data.conflicts.length > 0 ? (
        <RowGroup data-testid="computer-conflicts">
          {data.conflicts.map((line) => <RowEmpty key={line}><span className={s.warn}>{line}</span></RowEmpty>)}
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
  return <Switch label={t('computerSettings.allowSystemSettings')} checked={view.allowSystemSettings} disabled={pending} onChange={(on) => void backend.setAllowSystemSettings.run(on)} />
}

function MiniWindowSwitch({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const pending = useAsyncPending(backend.setMiniWindow)
  return <Switch label={t('computerSettings.miniWindow')} checked={view.miniWindow} disabled={pending} onChange={(on) => void backend.setMiniWindow.run(on)} />
}

function FlagSwitch({ label, checked, mutation }: { label: string; checked: boolean; mutation: ComputerSettingsBackend['setLiveView'] }) {
  const pending = useAsyncPending(mutation)
  return <Switch label={label} checked={checked} disabled={pending} onChange={(on) => void mutation.run(on)} />
}

/** auto 选的是第一家可用的;选了一家指定的就只用它,不可用时报错,不偷偷换一家。 */
export function driverInUse(view: ComputerSettingsView): string | null {
  if (view.driver !== COMPUTER_DRIVER_AUTO) return view.drivers.some((one) => one.id === view.driver && one.available) ? view.driver : null
  return view.drivers.find((one) => one.available)?.id ?? null
}

function Drivers({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  const pending = useAsyncPending(backend.setDriver)
  const options = useMemo(() => {
    const listed = [{ value: COMPUTER_DRIVER_AUTO, label: t('computerSettings.driverAuto') }, ...view.drivers.map((one) => ({ value: one.id, label: one.name }))]
    return listed.some((one) => one.value === view.driver) ? listed : [...listed, { value: view.driver, label: view.driver }]
  }, [t, view.driver, view.drivers])
  const using = driverInUse(view)
  return (
    <SettingsBlock title={t('computerSettings.drivers')} help={t('computerSettings.driversHelp')}>
      <RowGroup data-testid="computer-drivers">
        <Row label={t('computerSettings.driver')} note={using === null ? <span className={s.warn} data-testid="computer-driver-none">{t(view.driver === COMPUTER_DRIVER_AUTO ? 'computerSettings.noDriver' : 'computerSettings.pickedUnavailable')}</span> : null}>
          <Select label={t('computerSettings.driver')} value={view.driver} disabled={pending} options={options} onChange={(driver) => void backend.setDriver.run(driver)} />
        </Row>
        {view.drivers.map((one) => (
          <Row key={one.id} label={one.name} data-testid="computer-driver" data-driver={one.id} data-available={one.available ? 'true' : 'false'} data-in-use={one.id === using ? 'true' : 'false'}>
            <StatusDot tone={one.id === using ? 'ok' : one.available ? 'idle' : 'off'} />
            <span className={s.value}>{one.id === using ? t('computerSettings.driverInUse') : one.available ? t('computerSettings.driverReady') : one.reason ?? t('computerSettings.driverMissing')}</span>
          </Row>
        ))}
      </RowGroup>
    </SettingsBlock>
  )
}

function Permissions({ backend }: { backend: ComputerSettingsBackend }) {
  const t = useT()
  const query = backend.permissions()
  const { data, error, inflight } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const recheck = <Button size="xs" variant="ghost" disabled={inflight} data-testid="computer-permissions-recheck" onClick={() => void query.refetch()}>{t(inflight ? 'computerSettings.checking' : 'computerSettings.recheck')}</Button>
  return (
    <SettingsBlock title={t('computerSettings.permissions')} help={t('computerSettings.permissionsHelp')} actions={recheck} testId="computer-permissions">
      <RowGroup>
        {error ? <RowEmpty><span className={s.warn}>{`${t('computerSettings.permissionsFailed')} · ${error}`}</span></RowEmpty> : null}
        {data === undefined ? null : data === null ? (
          <RowEmpty data-testid="computer-permissions-none">{t('computerSettings.permissionsNoDriver')}</RowEmpty>
        ) : data.grantee === null && data.problem === null ? (
          <RowEmpty data-testid="computer-permissions-self">{t('computerSettings.permissionsByDriver', { driver: data.driverName })}</RowEmpty>
        ) : (
          <PermissionRows t={t} view={data} backend={backend} />
        )}
      </RowGroup>
    </SettingsBlock>
  )
}

function PermissionRows({ t, view, backend }: { t: TFn; view: ComputerPermissionsView; backend: ComputerSettingsBackend }) {
  const canOpen = canRunClientActions()
  const requesting = useAsyncPending(backend.requestPermissions)
  const missing = view.accessibility !== true || view.screenRecording !== true
  const rows = [
    { pane: 'accessibility' as const, label: t('computerSettings.accessibility'), granted: view.accessibility },
    { pane: 'screenRecording' as const, label: t('computerSettings.screenRecording'), granted: view.screenRecording },
  ]
  return (
    <>
      {view.problem ? <RowEmpty><span className={s.warn} data-testid="computer-permissions-problem">{t('computerSettings.permissionsProblem', { driver: view.driverName, problem: view.problem })}</span></RowEmpty> : null}
      {view.grantee ? <RowEmpty>{t('computerSettings.grantee', { app: view.grantee })}</RowEmpty> : null}
      {view.canRequest && missing ? (
        <Row label={t('computerSettings.request')} help={t('computerSettings.requestHelp')}>
          <Button size="xs" disabled={requesting} data-testid="computer-permissions-request" onClick={() => void backend.requestPermissions.run()}>{t(requesting ? 'computerSettings.requesting' : 'computerSettings.requestButton')}</Button>
        </Row>
      ) : null}
      {rows.map((row) => (
        <Row key={row.pane} label={row.label} data-testid="computer-permission" data-pane={row.pane} data-granted={row.granted === null ? 'unknown' : String(row.granted)}>
          <StatusDot tone={row.granted === true ? 'ok' : row.granted === false ? 'warn' : 'idle'} />
          <span className={s.value}>{t(row.granted === true ? 'computerSettings.allowed' : row.granted === false ? 'computerSettings.notAllowed' : 'computerSettings.unknown')}</span>
          {canOpen && row.granted !== true ? (
            <Button size="xs" onClick={() => void openSystemSettingsViaHost(row.pane)}>{t('computerSettings.openSystemSettings')}</Button>
          ) : null}
        </Row>
      ))}
      {view.background === 'skylight' || view.background === 'public' ? (
        <Row label={t('computerSettings.background')} help={t(view.background === 'skylight' ? 'computerSettings.backgroundHelp' : 'computerSettings.backgroundPublicHelp')} data-testid="computer-background" data-background={view.background}>
          <StatusDot tone={view.background === 'skylight' ? 'ok' : 'warn'} />
          <span className={s.value}>{t(view.background === 'skylight' ? 'computerSettings.backgroundSkyLight' : 'computerSettings.backgroundPublic')}</span>
        </Row>
      ) : null}
    </>
  )
}

function Granted({ backend, view }: { backend: ComputerSettingsBackend; view: ComputerSettingsView }) {
  const t = useT()
  return (
    <SettingsBlock title={t('computerSettings.granted.title')} help={t('computerSettings.granted.help')}>
      <RowGroup data-testid="computer-granted">
        {view.granted.length === 0 ? <RowEmpty data-testid="computer-granted-empty">{t('computerSettings.granted.empty')}</RowEmpty> : null}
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

/** 你自己的「不许操控」名单:输入显示名或 bundle id(下拉里有驱动列得出的 app),回车或按「加入」;每一行能删。 */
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
        <Row label={t('computerSettings.never.add')}>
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
        {view.neverApps.length === 0 ? <RowEmpty data-testid="computer-never-empty">{t('computerSettings.never.empty')}</RowEmpty> : null}
        {view.neverApps.map((app) => (
          <Row key={app} label={app} data-testid="computer-never-app" data-app={app}>
            <IconButton icon={X} size="sm" label={t('computerSettings.never.remove', { app })} disabled={pending} onClick={() => remove(app)} />
          </Row>
        ))}
      </RowGroup>
    </SettingsBlock>
  )
}
