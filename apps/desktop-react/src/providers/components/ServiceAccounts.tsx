import { useStore } from 'zustand'
import { LogIn, LogOut, Plus, Trash2 } from '../../components/icons'
import { MoreMenu } from '../../content/settings/MoreMenu'
import { SettingsBlock } from '../../content/settings/SettingsPage'
import s from '../../content/settings/SettingsLayout.module.css'
import { useAsyncPending, useQuery } from '../../data/kernel'
import type { ProviderSettingsBackend, ServiceAccount, ServiceProvider } from '../../data/provider-settings'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { useConfirm } from '../../ui/Dialog'
import { MenuItem, MenuSeparator } from '../../ui/Menu'
import { Row, RowGroup } from '../../ui/RowGroup'
import { IDLE_AUTH_FLOW } from '../auth'
import { credentialsOfMember, serviceAccountNoteOf } from '../model-services'
import { AuthFlowScreen } from './AuthFlowScreen'

export function ServiceAccounts({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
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
      title={t('providers.subAccount')}
      testId={`service-accounts-${member.id}`}
      {...(accounts.length > 0 && !flow.kind
        ? { actions: <Button variant="ghost" disabled={flow.busy || busy} data-testid="service-account-add" onClick={() => signIn()}><Plus aria-hidden="true" />{t('modelServices.accountAdd')}</Button> }
        : {})}
    >
      <RowGroup>
        {flow.kind ? (
          <div className={`${s.tokensBox} ${s.form}`}>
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
          <Row label={t('modelServices.subscriptionPitch')} note={error} {...(error ? { noteTone: 'danger' as const } : {})}>
            <Button variant="primary" disabled={flow.busy} data-testid="service-account-sign-in" onClick={() => signIn()}>
              {t(flow.busy ? 'modelServices.signingIn' : 'providers.subSignIn')}
            </Button>
          </Row>
        ) : null}
        {flow.kind ? null : accounts.map((account, index) => (
          <AccountRow
            key={account.id}
            account={account}
            name={account.account.trim() || t('providers.subAccountNumbered', { n: index + 1 })}
            state={serviceAccountNoteOf(t, member, credentials, account.id)}
            busy={busy}
            signingIn={flow.busy}
            onSignIn={() => signIn(account.id)}
            onLogout={() => void backend.logout(spaceId, member.id, account.id)}
            onRemove={() => void backend.removeCredential(spaceId, member.id, account.id)}
          />
        ))}
      </RowGroup>
      {error && accounts.length > 0 && !flow.kind ? <p className={`${s.quiet} ${s.danger}`} role="alert">{error}</p> : null}
    </SettingsBlock>
  )
}

function AccountRow({
  account,
  name,
  state,
  busy,
  signingIn,
  onSignIn,
  onLogout,
  onRemove,
}: {
  account: ServiceAccount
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
    <Row label={name} data-testid={`oauth-account-${account.id}`} data-needs-login={account.needsLogin ? 'true' : undefined}>
      {account.needsLogin ? (
        <>
          <span className={s.warn}>{t('modelServices.accountNeedsLogin')}</span>
          <Button disabled={signingIn || busy} data-testid={`oauth-account-relogin-${account.id}`} onClick={onSignIn}>
            {t(signingIn ? 'modelServices.signingIn' : 'modelServices.accountRelogin')}
          </Button>
        </>
      ) : state ? (
        <span className={account.failure ? s.warn : s.value} data-testid={`oauth-account-note-${account.id}`}>{state}</span>
      ) : null}
      <MoreMenu label={t('settings.moreOf', { name })} disabled={busy} testId={`oauth-account-menu-${account.id}`}>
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
