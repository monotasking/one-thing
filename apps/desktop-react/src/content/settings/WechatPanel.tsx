import { CircleAlert } from '../../components/icons'
import { useEffect, useMemo, useState } from 'react'
import { useAsyncPending, useMutation, useQuery } from '../../data/kernel'
import type { WechatBackend, WechatTicket, WechatView } from '../../data/wechat-backend'
import { wechatBackend } from '../../data/wechat-source'
import { useT, type TFn } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { useConfirm } from '../../ui/Dialog'
import { HelpTip } from '../../ui/HelpTip'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '../../ui/Item'
import { QrCode } from '../../ui/QrCode'
import { Select } from '../../ui/Select'
import { StatusDot } from '../../ui/StatusDot'
import { Switch } from '../../ui/Switch'
import { useWorkspaceViews } from '../../workspace/store'
import shared from './Settings.module.css'
import s from './WechatPanel.module.css'
import { Alert, AlertDescription, AlertTitle } from '../../ui/Alert'

/**
 * 扩展页「微信」那只扩展的详情(10-26;登记在 `extension-panels.tsx`,数据层 `data/wechat-backend.ts`)。
 *
 * 从上到下:收消息的开关;账号那一块(没登录 = 「扫码登录」,点了出一张码与它还剩多久;登录了 = 账号、在不在收、最近一次出错的原话、
 * 「退出登录」);消息进哪个工作区;白名单(一位一行,能移出)。扫码那位登录成功后自动进白名单,码自己收起来(后端经信号告知)。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:住在扩展详情的「设置」一节里;状态与那张码的寿命归数据层(离开这一页再回来,码还在、倒数接着走)。倒数每秒走一格,只在
 * 码在屏上时走(effect 里起、卸载时停)。
 * UI 生命状态:首载一句「正在读取」;读不到一行原话;没登录 / 有码在等 / 码过期了 / 登录了 / 登录了但暂停收 / 出过错 六种;白名单空时
 * 一句「白名单是空的」;超量(几十位联系人)纵向长表,id 单行截断。
 * UI 交互状态:开关乐观翻(写着时禁灰);「扫码登录」「重新获取」「退出登录」AsyncButton 自带忙态,退出先确认;移出按那一位忙。
 */
export function WechatPanel() {
  const t = useT()
  const backend = wechatBackend()
  if (!backend) return null
  return <WechatBody backend={backend} t={t} />
}

function WechatBody({ backend, t }: { backend: WechatBackend; t: TFn }) {
  const status = backend.status()
  const ticketQuery = backend.ticket()
  const { data, error, phase } = useQuery(status)
  const ticket = useQuery(ticketQuery).data ?? null
  const loginError = useMutation(backend.login).error
  useEffect(() => {
    void status.ensure()
    void ticketQuery.ensure()
  }, [status, ticketQuery])
  if (!data) {
    if (error) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('wechat.loadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
    return phase === 'initial' ? <div className={shared.sectionNote} role="status">{t('wechat.loading')}</div> : null
  }
  return (
    <div className={s.panel} data-testid="wechat-panel" data-logged-in={data.loggedIn ? 'true' : 'false'}>
      <EnabledRow backend={backend} view={data} t={t} />
      {data.loggedIn ? <Account backend={backend} view={data} t={t} /> : <SignIn backend={backend} ticket={ticket} error={loginError} t={t} />}
      <SpaceRow backend={backend} view={data} t={t} />
      <Allowlist backend={backend} view={data} t={t} />
    </div>
  )
}

function EnabledRow({ backend, view, t }: { backend: WechatBackend; view: WechatView; t: TFn }) {
  const pending = useAsyncPending(backend.setEnabled)
  return (
    <div className={shared.settingRow}>
      <span className={shared.settingRowLabel}>{t('wechat.receive')}</span>
      <Switch label={t('wechat.receive')} checked={view.enabled} disabled={pending} onChange={(enabled) => void backend.setEnabled.run(enabled)} />
    </div>
  )
}

function Account({ backend, view, t }: { backend: WechatBackend; view: WechatView; t: TFn }) {
  const confirm = useConfirm()
  const paused = view.enabled && !view.polling
  const tone = !view.enabled ? 'off' : paused || view.lastError ? 'warn' : 'ok'
  const state = !view.enabled ? t('wechat.stateOff') : paused ? t('wechat.statePaused') : t('wechat.stateOn')
  return (
    <div className={s.block} data-testid="wechat-account">
      <div className={shared.settingRow}>
        <span className={s.account}>
          <StatusDot tone={tone} size="sm" />
          <span className={s.accountText} data-testid="wechat-account-name">{t('wechat.signedInAs', { name: view.account?.name ?? '' })}</span>
          <span className={s.state} data-testid="wechat-state">{state}</span>
        </span>
        <AsyncButton
          action={backend.logout}
          pendingLabel={t('wechat.signingOut')}
          data-testid="wechat-logout"
          onClick={async () => {
            if (await confirm({ title: t('wechat.signOutTitle'), confirmLabel: t('wechat.signOut') })) void backend.logout.run()
          }}
        >
          {t('wechat.signOut')}
        </AsyncButton>
      </div>
      {view.lastError ? (
        <div className={s.feedback} role="status" data-testid="wechat-error">
          <StatusDot tone="warn" size="sm" />
          <span>{view.lastError}</span>
        </div>
      ) : null}
    </div>
  )
}

/** 码还剩多少秒(过期了为 0)。只在码在屏上时每秒走一格。 */
function useSecondsLeft(ticket: WechatTicket | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticket) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticket])
  return ticket ? Math.max(0, Math.ceil((ticket.expiresAt - now) / 1000)) : 0
}

function SignIn({ backend, ticket, error, t }: { backend: WechatBackend; ticket: WechatTicket | null; error: string | undefined; t: TFn }) {
  const left = useSecondsLeft(ticket)
  const expired = ticket !== null && left === 0
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <div className={s.block} data-testid="wechat-signin">
      <div className={shared.settingRow}>
        <span className={s.account}>
          <StatusDot tone="off" size="sm" />
          <span className={s.accountText}>{t('wechat.signedOut')}</span>
        </span>
        <AsyncButton action={backend.login} pendingLabel={t('wechat.fetchingCode')} data-testid="wechat-login" onClick={() => void backend.login.run()}>
          {t(ticket ? 'wechat.newCode' : 'wechat.signIn')}
        </AsyncButton>
      </div>
      {error ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('wechat.codeFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      {ticket && !expired ? (
        <div className={s.qrRow} data-testid="wechat-qr">
          <QrCode value={ticket.qrcode} label={t('wechat.qrLabel')} testId="wechat-qr-code" />
          <div className={s.qrSide}>
            <span className={shared.settingRowLabel}>{t('wechat.scan')}</span>
            <span className={shared.settingRowHint} data-testid="wechat-qr-left">{t('wechat.expiresIn', { time: clock })}</span>
          </div>
        </div>
      ) : null}
      {expired ? <div className={s.feedback} role="status" data-testid="wechat-qr-expired">{t('wechat.codeExpired')}</div> : null}
    </div>
  )
}

function SpaceRow({ backend, view, t }: { backend: WechatBackend; view: WechatView; t: TFn }) {
  const spaces = useWorkspaceViews()
  const pending = useAsyncPending(backend.setSpace)
  const options = useMemo(() => {
    const listed = spaces.map((space) => ({ value: space.id, label: space.name }))
    return listed.some((one) => one.value === view.space) ? listed : [...listed, { value: view.space, label: view.space }]
  }, [spaces, view.space])
  return (
    <div className={s.block}>
      <div className={shared.settingRow}>
        <span className={shared.settingRowLabel}>{t('wechat.space')}</span>
        <Select size="sm" className={s.select} label={t('wechat.space')} value={view.space} disabled={pending} options={options} onChange={(space) => void backend.setSpace.run(space)} />
      </div>
      {view.spaceProblem ? (
        <div className={s.feedback} role="status">
          <StatusDot tone="warn" size="sm" />
          <span>{view.spaceProblem}</span>
        </div>
      ) : null}
    </div>
  )
}

function Allowlist({ backend, view, t }: { backend: WechatBackend; view: WechatView; t: TFn }) {
  return (
    <div className={s.block}>
      <span className={s.title}>
        {t('wechat.allowlist')}
        <HelpTip content={t('wechat.allowlistHelp')} />
      </span>
      {view.allowlist.length === 0 ? (
        <div className={shared.sectionNote} data-testid="wechat-allowlist-empty">{t('wechat.allowlistEmpty')}</div>
      ) : (
        <ItemGroup data-testid="wechat-allowlist">
          {view.allowlist.map((id) => (
            <ContactRow key={id} backend={backend} id={id} t={t} />
          ))}
        </ItemGroup>
      )}
    </div>
  )
}

function ContactRow({ backend, id, t }: { backend: WechatBackend; id: string; t: TFn }) {
  return (
    <Item variant="outline" size="sm" data-testid="wechat-contact" data-contact={id}>
      <ItemContent>
        <ItemTitle className={s.contact}>{id}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <AsyncButton action={backend.removeContact} pendingKey={id} pendingLabel={t('wechat.removing')} onClick={() => void backend.removeContact.run(id)}>
          {t('wechat.remove')}
        </AsyncButton>
      </ItemActions>
    </Item>
  )
}
