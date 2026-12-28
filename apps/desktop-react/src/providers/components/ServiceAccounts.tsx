import type { ReactNode } from 'react'
import { useStore } from 'zustand'
import { LogIn, LogOut, Plus, Trash2 } from '../../components/icons'
import { MoreMenu } from '../../content/settings/MoreMenu'
import { SettingsBlock } from '../../content/settings/SettingsPage'
import shared from '../../content/settings/SettingsLayout.module.css'
import { useAsyncPending, useQuery } from '../../data/kernel'
import type { ProviderSettingsBackend, ServiceAccount, ServiceProvider } from '../../data/provider-settings'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { useConfirm } from '../../ui/Dialog'
import { MenuItem, MenuSeparator } from '../../ui/Menu'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Tooltip } from '../../ui/Tooltip'
import { IDLE_AUTH_FLOW } from '../auth'
import { credentialsOfMember, serviceAccountNoteOf } from '../model-services'
import { AuthFlowScreen } from './AuthFlowScreen'
import s from './ServiceDetail.module.css'

export function ServiceAccounts({ backend, spaceId, member, children }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider; children?: ReactNode }) {
  const t = useT()
  const credentials = useQuery(backend.credentials.get(spaceId)).data ?? []
  const live = useStore(backend.live)
  const busy = useAsyncPending(backend.keyWrites, backend.poolKey(member.id))
  const flow = live.flows[member.id] ?? IDLE_AUTH_FLOW
  const accounts = credentialsOfMember(member, credentials).filter((one): one is ServiceAccount => one.kind === 'subscription')
  const signIn = (credentialId?: string) => void backend.signIn(spaceId, member.id, credentialId)
  const error = flow.error ?? live.poolErrors[member.id]
  return (
    <SettingsBlock
      title={t('modelServices.connection')}
      testId={`service-connection-${member.id}`}
      {...(accounts.length > 0 && !flow.kind
        ? { actions: <Button variant="ghost" disabled={flow.busy || busy} data-testid="service-account-add" onClick={() => signIn()}><Plus aria-hidden="true" />{t('modelServices.accountAdd')}</Button> }
        : {})}
    >
      <RowGroup layout="form" className={s.connection}>
        {flow.kind ? (
          <div className={`${shared.tokensBox} ${shared.form}`}>
            <AuthFlowScreen
              flow={flow}
              onOpen={() => void backend.openSignInPage(member.id)}
              onCode={(text) => backend.setSignInText(member.id, text)}
              onSubmitCode={() => void backend.submitSignInText(member.id)}
              onCancel={() => void backend.cancelSignIn(member.id)}
              onRetry={() => signIn(flow.target?.entryId)}
            />
          </div>
        ) : null}
        {!flow.kind && accounts.length === 0 ? (
          <Row label={t('providers.subAccount')}>
            <Button disabled={flow.busy} data-testid="service-account-sign-in" onClick={() => signIn()}>
              {t(flow.busy ? 'modelServices.signingIn' : 'providers.subSignIn')}
            </Button>
          </Row>
        ) : null}
        {flow.kind ? null : accounts.map((account, index) => (
          <AccountRow
            key={account.id}
            account={account}
            first={index === 0}
            name={account.account.trim() || t('providers.subAccountNumbered', { n: index + 1 })}
            state={serviceAccountNoteOf(t, member, credentials, account.id)}
            busy={busy}
            signingIn={flow.busy}
            onSignIn={() => signIn(account.id)}
            onLogout={() => void backend.logout(spaceId, member.id, account.id)}
            onRemove={() => void backend.removeCredential(spaceId, member.id, account.id)}
          />
        ))}
        {error && !flow.kind ? <p className={s.error} role="alert">{error}</p> : null}
        {children}
      </RowGroup>
    </SettingsBlock>
  )
}

function AccountRow({
  account,
  first,
  name,
  state,
  busy,
  signingIn,
  onSignIn,
  onLogout,
  onRemove,
}: {
  account: ServiceAccount
  first: boolean
  name: string
  state: string | null
  busy: boolean
  signingIn: boolean
  onSignIn: () => void
  onLogout: () => void
  onRemove: () => void
}) {
  const t = useT()
  const confirm = useConfirm()
  const remove = async () => {
    if (await confirm({ title: t('modelServices.accountRemoveTitle', { name }), description: t('modelServices.accountRemoveBody'), confirmLabel: t('providers.keyDelete') })) onRemove()
  }
  return (
    <Row label={first ? t('providers.subAccount') : ''} data-testid={`oauth-account-${account.id}`} data-needs-login={account.needsLogin ? 'true' : undefined}>
      <span className={s.account}>
        <Tooltip content={name}><span className={s.accountName}>{name}</span></Tooltip>
        {account.needsLogin ? null : state ? <span className={s.hint} data-testid={`oauth-account-note-${account.id}`}>{state}</span> : null}
      </span>
      {account.needsLogin ? (
        <>
          <span className={s.hint}>{t('modelServices.accountNeedsLogin')}</span>
          <Button disabled={signingIn || busy} data-testid={`oauth-account-relogin-${account.id}`} onClick={onSignIn}>
            {t(signingIn ? 'modelServices.signingIn' : 'modelServices.accountRelogin')}
          </Button>
        </>
      ) : null}
      <MoreMenu size="sm" label={t('settings.moreOf', { name })} disabled={busy} testId={`oauth-account-menu-${account.id}`}>
        {(close) => (
          <>
            <MenuItem icon={LogIn} disabled={signingIn} testId={`oauth-account-reauth-${account.id}`} onClick={() => (close(), onSignIn())}>{t('modelServices.accountRelogin')}</MenuItem>
            {account.needsLogin ? null : (
              <MenuItem icon={LogOut} testId={`oauth-account-logout-${account.id}`} onClick={() => (close(), onLogout())}>{t('modelServices.accountLogout')}</MenuItem>
            )}
            <MenuSeparator />
            <MenuItem icon={Trash2} danger testId={`oauth-account-remove-${account.id}`} onClick={() => (close(), void remove())}>{t('providers.keyMenuDelete')}</MenuItem>
          </>
        )}
      </MoreMenu>
    </Row>
  )
}
