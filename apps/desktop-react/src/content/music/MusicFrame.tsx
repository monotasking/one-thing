import { useEffect, useRef } from 'react'
import type { MusicRuntimeState } from '@shared/ipc/music'
import { CircleAlert, Info, LogIn } from '../../components/icons'
import { refreshMusicSource, musicOps } from '../../data/music-source'
import { useMutation } from '../../data/kernel'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { announce } from '../../ui/a11y/live-region'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Spinner } from '../../ui/Spinner'
import { StatusDot } from '../../ui/StatusDot'
import { AccountMenu } from './AccountMenu'
import { discStyle } from './ProgrammeSheet'
import type { MusicSectionSpec } from './sections'
import type { MusicStatus, MusicStatusAction } from './status'
import { splitTitle } from './turntable'
import s from './MusicFrame.module.css'
import panel from '../MusicPanel.module.css'



export function MusicHeader({
  sections,
  current,
  onNavigate,
  runtime,
  setupSection,
}: {
  sections: readonly MusicSectionSpec[]
  current: string
  onNavigate: (id: string) => void
  runtime?: MusicRuntimeState
  setupSection: string
}) {
  const t = useT()
  const ready = runtime?.setupStage === 'ready'
  const nav = sections.filter((row) => row.nav)
  return (
    <header className={s.header} data-testid="music-header">
      <nav className={s.nav} aria-label={t('music.navLabel')}>
        <Segmented<string>
          label={t('music.navLabel')}
          value={current}
          onChange={onNavigate}
          data-testid="music-nav"
          options={nav.map((row) => ({ value: row.id, label: t(row.labelKey) }))}
        />
      </nav>
      <span className={s.headerEnd}>
        {ready && runtime ? (
          <AccountMenu state={runtime} onOpenAccount={() => onNavigate(setupSection)} />
        ) : runtime ? (
          <Button
            variant="primary"
            aria-current={current === setupSection ? 'page' : undefined}
            data-testid="music-login"
            onClick={() => onNavigate(setupSection)}
          >
            <LogIn className={s.buttonIcon} aria-hidden="true" />
            <span className={s.loginLabel}>{t('music.login')}</span>
          </Button>
        ) : null}
      </span>
    </header>
  )
}


function messageOf(t: ReturnType<typeof useT>, status: MusicStatus): string {
  if (status.kind === 'error') return status.vars.message ?? ''
  if (status.kind === 'unreachable') return t('music.backendNotReady')
  return t(status.row.labelKey, status.vars)
}

const MESSAGE_TESTID: Partial<Record<MusicStatus['kind'], string>> = {
  unreachable: 'music-not-ready',
  error: 'music-backend-error',
}

function StatusActionButton({ action, onNavigate }: { action: MusicStatusAction; onNavigate: (id: string) => void }) {
  const t = useT()
  const resume = useMutation(musicOps.radioResume)
  if (action.kind === 'section') {
    return (
      <Button size="sm" data-testid="music-status-action" onClick={() => onNavigate(action.section)}>
        {t(action.labelKey)}
      </Button>
    )
  }
  if (action.kind === 'retry') {
    return (
      <Button size="sm" data-testid="music-status-action" onClick={refreshMusicSource}>
        {t(action.labelKey)}
      </Button>
    )
  }
  return (
    <Button
      size="sm"
      data-testid="music-status-action"
      disabled={resume.pending}
      aria-busy={resume.pending || undefined}
      onClick={() => void musicOps.radioResume.run({})}
    >
      {resume.pending ? t('common.working') : t(action.labelKey)}
    </Button>
  )
}

export function StatusBanner({ status, onNavigate }: { status: MusicStatus; onNavigate: (id: string) => void }) {
  const t = useT()
  const { row } = status
  if (!row.banner) return null
  const bad = row.tone === 'bad'
  const message = messageOf(t, status)
  return (
    <div className={s.banner} data-tone={row.tone} role={bad ? 'alert' : 'status'} data-testid="music-status-banner" data-kind={status.kind}>
      {row.ongoing ? (
        <Spinner />
      ) : bad ? (
        <CircleAlert className={s.bannerIcon} aria-hidden="true" />
      ) : (
        <Info className={s.bannerIcon} aria-hidden="true" />
      )}
      <span className={s.bannerText}>
        <p className={s.bannerMessage} data-testid={MESSAGE_TESTID[status.kind]}>
          {message}
        </p>
        {row.hintKey ? <p className={s.bannerHint}>{t(row.hintKey)}</p> : null}
      </span>
      {row.action ? <StatusActionButton action={row.action} onNavigate={onNavigate} /> : null}
    </div>
  )
}

export function useStatusAnnouncer(status: MusicStatus): void {
  const t = useT()
  const last = useRef<string | null>(null)
  const text = status.kind === 'error' ? t('music.status.error') : t(status.row.labelKey, status.vars)
  useEffect(() => {
    const previous = last.current
    last.current = status.kind
    if (previous === null || previous === status.kind) return
    if (status.kind === 'connecting') return
    announce(text, { level: status.row.tone === 'bad' ? 'assertive' : 'polite' })
  }, [status.kind, status.row.tone, text])
}


const STAGE_STEP: Record<string, { n: number; key: MessageKey }> = {
  env: { n: 1, key: 'music.onboard.envTitle' },
  credentials: { n: 2, key: 'music.onboard.credentialsTitle' },
  login: { n: 3, key: 'music.onboard.loginTitle' },
}

export function LoginGate({
  runtime,
  sectionLabel,
  onLogin,
}: {
  runtime: MusicRuntimeState
  sectionLabel: string
  onLogin: () => void
}) {
  const t = useT()
  const step = STAGE_STEP[runtime.setupStage]
  return (
    <div className={s.gate} data-testid="music-login-gate">
      <LogIn className={s.gateIcon} aria-hidden="true" />
      <h2 className={s.gateTitle}>{t('music.gate.title')}</h2>
      <p className={s.gateBody}>{t('music.gate.body', { section: sectionLabel })}</p>
      {step ? <p className={s.hint}>{t('music.gate.step', { n: step.n, total: 3, title: t(step.key) })}</p> : null}
      <Button variant="primary" data-testid="music-gate-login" onClick={onLogin}>
        {t(runtime.setupStage === 'login' ? 'music.status.goLogin' : 'music.status.goSetup')}
      </Button>
    </div>
  )
}


export function NowLine({
  title,
  status,
  onNavigate,
}: {
  title?: string
  status: MusicStatus
  onNavigate: (id: string) => void
}) {
  const t = useT()
  const { name, artist } = splitTitle(title)
  const { row } = status
  const guide = !name && !row.banner && row.action?.kind === 'section' ? row.action : undefined
  return (
    <div className={s.nowLine} data-testid="music-now-line">
      {name ? (
        <>
          <span className={panel.disc} style={discStyle(title)} aria-hidden="true" />
          <span className={s.nowText}>
            <span className={s.nowName}>{name}</span>
            {artist ? <span className={s.nowArtist}>{artist}</span> : null}
          </span>
        </>
      ) : (
        <span className={s.nowText}>
          <span className={s.nowIdle}>{row.hintKey && !row.banner ? t(row.hintKey) : t('music.nowIdle')}</span>
        </span>
      )}
      {guide ? <StatusActionButton action={guide} onNavigate={onNavigate} /> : null}
      
      <span className={s.state} data-tone={row.tone} data-testid="music-status-pill" data-kind={status.kind}>
        {row.ongoing ? <Spinner /> : <StatusDot tone={row.tone} size="sm" />}
        <span className={s.stateLabel}>{t(row.labelKey, status.vars)}</span>
      </span>
    </div>
  )
}
