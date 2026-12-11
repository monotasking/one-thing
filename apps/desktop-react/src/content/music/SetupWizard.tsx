import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MusicRuntimeState, MusicSetupStage } from '@shared/ipc/music'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { SecretInput } from '../../ui/SecretInput'
import { useMutation } from '../../data/kernel'
import { musicSetupOp } from '../../data/music-source'
import { useInstallLog } from '../../data/music-setup-log'
import { COPY_FEEDBACK_MS, MUSIC_LOGIN_POLL_MS } from '../../components/motion'
import { announce } from '../../ui/a11y/live-region'
import { copyText } from '../../services/clipboard'
import { openBrowser } from '../browser-launcher'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import { QrCode } from '../../ui/QrCode'
import s from '../MusicPanel.module.css'


type WizardStep = MusicSetupStage

export function useSetupWizardVisible(stage: MusicSetupStage | undefined): boolean {
  if (stage === undefined) return false
  return stage !== 'ready'
}

export function SetupWizard({
  state,
  withHeader = true,
}: {
  state: MusicRuntimeState
  withHeader?: boolean
}) {
  const t = useT()
  const step: WizardStep = state.setupStage
  return (
    <section className={s.wizard} data-testid="music-setup" data-step={step} data-bare={withHeader ? undefined : ''}>
      {withHeader && (
        <header className={s.wizardHead}>
          <h2 className={s.wizardTitle}>{t('music.setup.title')}</h2>
          <Steps step={step} />
        </header>
      )}
      {step === 'env' && <EnvStep t={t} state={state} />}
      {step === 'credentials' && <CredentialsStep t={t} />}
      {step === 'login' && <LoginStep t={t} state={state} />}
    </section>
  )
}

const ORDER: readonly MusicSetupStage[] = ['env', 'credentials', 'login']

function Steps({ step }: { step: MusicSetupStage }) {
  const at = ORDER.indexOf(step)
  return (
    <div className={s.wizardSteps} aria-hidden="true">
      {ORDER.map((id, index) => (
        <i
          key={id}
          className={s.wizardStep}
          data-state={at < 0 || index < at ? 'done' : index === at ? 'on' : undefined}
        />
      ))}
    </div>
  )
}


function EnvStep({ t, state }: { t: TFn; state: MusicRuntimeState }) {
  const env = state.env
  const probeOp = musicSetupOp('check-env')
  const probe = useMutation(probeOp)
  const asked = useRef(false)
  useEffect(() => {
    if (env || asked.current) return
    asked.current = true
    void probeOp.run({})
  }, [env, probeOp])

  const tools = env ? Object.keys(env.tools) : ['', '']
  return (
    <>
      <p className={s.wizardHint} data-step-hint>{t('music.setup.envHint')}</p>
      <div className={s.wizardBox}>
        {tools.map((tool, index) => (
          <ToolRow key={tool || index} t={t} tool={tool} state={state} />
        ))}
      </div>
      {probe.error && (
        <p className={s.bad} data-testid="music-setup-env-error">
          {probe.error}
        </p>
      )}
      
      <div className={s.wizardFoot}>
        <AsyncButton
          action={probeOp}
          pendingLabel={t('music.setup.probing')}
          variant="outline"
          size="sm"
          data-testid="music-setup-recheck"
          onClick={() => void probeOp.run({})}
        >
          {t('music.setup.recheck')}
        </AsyncButton>
      </div>
    </>
  )
}

function ToolRow({ t, tool, state }: { t: TFn; tool: string; state: MusicRuntimeState }) {
  const status = tool ? state.env?.tools[tool] : undefined
  const installOp = musicSetupOp('install-tool', tool || 'unknown')
  const install = useMutation(installOp)
  const lines = useInstallLog((log) => (tool ? log.byTool[tool] : undefined))
  const installed = status?.installed === true

  return (
    <div className={s.toolLine} data-tool={tool || undefined} data-testid={tool ? `music-tool-${tool}` : undefined}>
      <b className={s.toolName}>{tool || t('music.setup.probing')}</b>
      {installed ? (
        <span className={s.toolOk} data-testid={`music-tool-ok-${tool}`}>
          {status?.version ? t('music.setup.installed', { version: status.version }) : t('music.setup.installedPlain')}
        </span>
      ) : (
        <AsyncButton
          action={installOp}
          pendingLabel={t('music.setup.installing')}
          size="sm"
          disabled={!tool}
          data-testid={tool ? `music-install-${tool}` : undefined}
          onClick={() => void installOp.run({})}
        >
          {install.error ? t('music.setup.retry') : t('music.setup.install')}
        </AsyncButton>
      )}
      {lines && lines.length > 0 && <InstallLog lines={lines} label={t('music.setup.output', { tool })} />}
      {install.error && (
        <p className={s.bad} data-testid={`music-install-error-${tool}`}>
          {install.error}
        </p>
      )}
    </div>
  )
}

function InstallLog({ lines, label }: { lines: readonly string[]; label: string }) {
  const ref = useRef<HTMLPreElement | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (element) element.scrollTop = element.scrollHeight
  }, [lines])
  return (
    <pre ref={ref} className={s.installLog} aria-label={label} data-testid="music-install-log">
      {lines.join('\n')}
    </pre>
  )
}


function CredentialsStep({ t }: { t: TFn }) {
  const [appId, setAppId] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const saveOp = musicSetupOp('set-credentials')
  const save = useMutation(saveOp)
  const ready = appId.trim() !== '' && privateKey.trim() !== ''

  return (
    <form
      className={s.wizardForm}
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready) return
        void saveOp.run({ appId: appId.trim(), privateKey: privateKey.trim() })
      }}
    >
      <p className={s.wizardHint} data-step-hint>{t('music.setup.credentialsHint')}</p>
      <div className={s.wizardBox}>
        <Field label={t('music.setup.appId')}>
          <AppIdInput value={appId} onChange={setAppId} />
        </Field>
        <Field label={t('music.setup.privateKey')}>
          <PrivateKeyInput t={t} value={privateKey} onChange={setPrivateKey} />
        </Field>
      </div>
      {save.error && (
        <p className={s.bad} data-testid="music-credentials-error">
          {save.error}
        </p>
      )}
      <div className={s.wizardFoot}>
        <AsyncButton
          action={saveOp}
          pendingLabel={t('common.working')}
          variant="primary"
          type="submit"
          disabled={!ready}
          data-testid="music-credentials-save"
        >
          {t('music.setup.save')}
        </AsyncButton>
      </div>
    </form>
  )
}

function AppIdInput({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const field = useFieldControlProps()
  return (
    <Input
      {...field}
      value={value}
      onValueChange={onChange}
      autoComplete="off"
      spellCheck={false}
      data-testid="music-app-id"
    />
  )
}

function PrivateKeyInput({ t, value, onChange }: { t: TFn; value: string; onChange: (next: string) => void }) {
  const field = useFieldControlProps()
  return (
    <SecretInput
      {...field}
      value={value}
      onValueChange={onChange}
      autoComplete="off"
      revealLabel={t('music.setup.revealKey')}
      hideLabel={t('music.setup.hideKey')}
      data-testid="music-private-key"
    />
  )
}


function LoginStep({ t, state }: { t: TFn; state: MusicRuntimeState }) {
  const login = state.login
  const startOp = musicSetupOp('login-start')
  const cancelOp = musicSetupOp('login-cancel')
  const start = useMutation(startOp)
  const cancel = useMutation(cancelOp)
  useLoginPolling(login.status)

  if (login.status === 'waiting' && login.url) {
    return <LoginWaiting t={t} url={login.url} cancelling={cancel.pending} onCancel={() => void cancelOp.run({})} />
  }

  const failed = login.status === 'failed' || login.status === 'quota'
  return (
    <>
      <p className={s.wizardHint} data-step-hint>{t('music.setup.loginHint')}</p>
      {failed && (
        <p className={s.bad} data-testid="music-login-error">
          {login.message ?? t('music.setup.loginFailed')}
        </p>
      )}
      {start.error && !failed && (
        <p className={s.bad} data-testid="music-login-error">
          {start.error}
        </p>
      )}
      <div className={s.wizardFoot}>
        <AsyncButton
          action={startOp}
          pendingLabel={t('music.setup.loginStarting')}
          variant="primary"
          data-testid="music-login-start"
          onClick={() => void startOp.run({})}
        >
          {failed ? t('music.setup.loginRetry') : t('music.setup.loginStart')}
        </AsyncButton>
      </div>
    </>
  )
}

function useLoginPolling(status: MusicRuntimeState['login']['status']): void {
  useEffect(() => {
    if (status !== 'waiting') return undefined
    const check = musicSetupOp('login-check')
    const timer = setInterval(() => {
      void check.run({})
    }, MUSIC_LOGIN_POLL_MS)
    return () => clearInterval(timer)
  }, [status])
}

function LoginWaiting({
  t,
  url,
  cancelling,
  onCancel,
}: {
  t: TFn
  url: string
  cancelling: boolean
  onCancel: () => void
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <div className={s.loginWait}>
      <QrCode value={url} label={t('music.setup.qrLabel')} testId="music-login-qr" />
      <div className={s.loginSide}>
        <p className={s.wizardHint}>{t('music.setup.scanHint')}</p>
        
        <p className={s.loginUrl} data-testid="music-login-url">
          {url}
        </p>
        <div className={s.loginKeys}>
          <Button size="sm" variant="primary" data-testid="music-login-open" onClick={() => void openBrowser(url)}>
            {t('music.setup.openInBrowser')}
          </Button>
          <Button
            size="sm"
            data-testid="music-login-copy"
            onClick={() => {
              void copyText(url).then((ok) => {
                announce(t(ok ? 'common.copied' : 'common.copyFailed'))
                setCopied(ok)
                clearTimeout(timer.current)
                timer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
              })
            }}
          >
            {copied ? t('common.copied') : t('music.setup.copyLink')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={cancelling}
            data-testid="music-login-cancel"
            onClick={onCancel}
          >
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
