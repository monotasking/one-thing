import { useEffect, useMemo, useState } from 'react'
import { X } from '../../components/icons'
import { useAsyncPending, useMutation, useQuery } from '../../data/kernel'
import type { WechatBackend, WechatTicket, WechatView } from '../../data/wechat-backend'
import { wechatBackend } from '../../data/wechat-source'
import { useT } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { useConfirm } from '../../ui/Dialog'
import { IconButton } from '../../ui/IconButton'
import { QrCode } from '../../ui/QrCode'
import { Row, RowEmpty, RowGroup } from '../../ui/RowGroup'
import { Select } from '../../ui/Select'
import { Switch } from '../../ui/Switch'
import { useWorkspaceViews } from '../../workspace/store'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock } from './SettingsPage'
import s from './SettingsLayout.module.css'

export function WechatPanel() {
  const backend = wechatBackend()
  return backend ? <WechatBody backend={backend} /> : null
}

export function WechatRosterStatus() {
  const backend = wechatBackend()
  return backend ? <WechatAccountName backend={backend} /> : null
}

function WechatAccountName({ backend }: { backend: WechatBackend }) {
  const t = useT()
  const status = backend.status()
  const { data } = useQuery(status)
  useEffect(() => {
    void status.ensure()
  }, [status])
  if (!data) return null
  return <>{data.loggedIn ? data.account?.name ?? '' : t('wechat.signedOut')}</>
}

function WechatBody({ backend }: { backend: WechatBackend }) {
  const t = useT()
  const status = backend.status()
  const ticketQuery = backend.ticket()
  const { data, error, phase, inflight } = useQuery(status)
  const ticket = useQuery(ticketQuery).data ?? null
  useEffect(() => {
    void status.ensure()
    void ticketQuery.ensure()
  }, [status, ticketQuery])
  if (!data) {
    if (error) return <LoadFailed title={t('wechat.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void status.refetch()} />
    return phase === 'initial' ? <p className={s.quiet} role="status">{t('wechat.loading')}</p> : null
  }
  return (
    <div className={s.stack} data-testid="wechat-panel" data-logged-in={data.loggedIn ? 'true' : 'false'}>
      {data.loggedIn ? (
        <>
          <Account backend={backend} view={data} />
          <Allowlist backend={backend} view={data} />
        </>
      ) : (
        <SignIn backend={backend} ticket={ticket} />
      )}
    </div>
  )
}

function Account({ backend, view }: { backend: WechatBackend; view: WechatView }) {
  const t = useT()
  const confirm = useConfirm()
  const switching = useAsyncPending(backend.setEnabled)
  const moving = useAsyncPending(backend.setSpace)
  const spaces = useWorkspaceViews()
  const options = useMemo(() => {
    const listed = spaces.map((space) => ({ value: space.id, label: space.name }))
    return listed.some((one) => one.value === view.space) ? listed : [...listed, { value: view.space, label: view.space }]
  }, [spaces, view.space])
  const paused = view.enabled && !view.polling
  return (
    <RowGroup data-testid="wechat-account">
      <Row label={t('wechat.account')}>
        <span className={s.value} data-testid="wechat-account-name">{view.account?.name ?? ''}</span>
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
      </Row>
      <Row label={t('wechat.receive')} note={view.lastError ? <span className={s.warn} data-testid="wechat-error">{view.lastError}</span> : null}>
        {view.enabled ? <span className={paused ? s.warn : s.value} data-testid="wechat-state">{t(paused ? 'wechat.statePaused' : 'wechat.stateOn')}</span> : null}
        <Switch label={t('wechat.receive')} checked={view.enabled} disabled={switching} onChange={(enabled) => void backend.setEnabled.run(enabled)} />
      </Row>
      <Row label={t('wechat.space')} note={view.spaceProblem ? <span className={s.warn}>{view.spaceProblem}</span> : null} wrap>
        <Select label={t('wechat.space')} value={view.space} disabled={moving} options={options} onChange={(space) => void backend.setSpace.run(space)} />
      </Row>
    </RowGroup>
  )
}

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

function SignIn({ backend, ticket }: { backend: WechatBackend; ticket: WechatTicket | null }) {
  const t = useT()
  const error = useMutation(backend.login).error
  const left = useSecondsLeft(ticket)
  const expired = ticket !== null && left === 0
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <RowGroup data-testid="wechat-signin">
      <Row
        label={t('wechat.signedOut')}
        note={error ? `${t('wechat.codeFailed')} · ${error}` : expired ? <span data-testid="wechat-qr-expired">{t('wechat.codeExpired')}</span> : null}
        {...(error ? { noteTone: 'danger' as const } : {})}
      >
        <AsyncButton
          variant={ticket ? 'secondary' : 'primary'}
          action={backend.login}
          pendingLabel={t('wechat.fetchingCode')}
          data-testid="wechat-login"
          onClick={() => void backend.login.run()}
        >
          {t(ticket ? 'wechat.newCode' : 'wechat.signIn')}
        </AsyncButton>
      </Row>
      {ticket && !expired ? (
        <div className={s.qr} data-testid="wechat-qr">
          <span>{t('wechat.scan')}</span>
          <QrCode value={ticket.qrcode} label={t('wechat.qrLabel')} testId="wechat-qr-code" />
          <span className={s.value} data-testid="wechat-qr-left">{t('wechat.expiresIn', { time: clock })}</span>
        </div>
      ) : null}
    </RowGroup>
  )
}

function Allowlist({ backend, view }: { backend: WechatBackend; view: WechatView }) {
  const t = useT()
  return (
    <SettingsBlock title={t('wechat.allowlist')} help={t('wechat.allowlistHelp')}>
      <RowGroup data-testid="wechat-allowlist">
        {view.allowlist.length === 0 ? <RowEmpty data-testid="wechat-allowlist-empty">{t('wechat.allowlistEmpty')}</RowEmpty> : null}
        {view.allowlist.map((id) => <ContactRow key={id} backend={backend} id={id} />)}
      </RowGroup>
    </SettingsBlock>
  )
}

function ContactRow({ backend, id }: { backend: WechatBackend; id: string }) {
  const t = useT()
  const removing = useAsyncPending(backend.removeContact, id)
  return (
    <Row label={id} data-testid="wechat-contact" data-contact={id}>
      <IconButton icon={X} size="sm" label={t('wechat.removeOf', { name: id })} disabled={removing} onClick={() => void backend.removeContact.run(id)} />
    </Row>
  )
}
