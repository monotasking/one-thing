import type { MusicPlayerBackend, MusicRuntimeState, MusicSetupStage } from '@shared/ipc/music'
import { useMutation } from '../../data/kernel'
import { musicSetupOp } from '../../data/music-source'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { useConfirm } from '../../ui/Dialog'
import { Segmented } from '../../ui/Segmented'
import { StatusDot } from '../../ui/StatusDot'
import type { StatusDotTone } from '../../ui/StatusDot'
import { MUSIC_DEFAULT_SECTION_ID } from './section-ids'
import { SetupWizard } from './SetupWizard'
import s from './MusicFrame.module.css'

const STEPS: readonly { stage: Exclude<MusicSetupStage, 'ready'>; titleKey: MessageKey; bodyKey: MessageKey }[] = [
  { stage: 'env', titleKey: 'music.onboard.envTitle', bodyKey: 'music.onboard.envBody' },
  { stage: 'credentials', titleKey: 'music.onboard.credentialsTitle', bodyKey: 'music.onboard.credentialsBody' },
  { stage: 'login', titleKey: 'music.onboard.loginTitle', bodyKey: 'music.onboard.loginBody' },
]

type StepState = 'done' | 'current' | 'todo'

function stepStateOf(stage: MusicSetupStage, index: number): StepState {
  const at = stage === 'ready' ? STEPS.length : STEPS.findIndex((step) => step.stage === stage)
  return index < at ? 'done' : index === at ? 'current' : 'todo'
}

const STEP_TONE: Record<StepState, StatusDotTone> = { done: 'ok', current: 'info', todo: 'off' }
const STEP_LABEL: Record<StepState, MessageKey> = {
  done: 'music.onboard.stepDone',
  current: 'music.onboard.stepCurrent',
  todo: 'music.onboard.stepTodo',
}

export function AccountSection({ runtime, navigate }: { runtime?: MusicRuntimeState; navigate: (id: string) => void }) {
  const t = useT()
  if (!runtime) {
    return (
      <div className={s.page} data-testid="music-section-account">
        <p className={s.hint}>{t('music.status.unreachableHint')}</p>
      </div>
    )
  }
  if (runtime.setupStage !== 'ready') {
    return (
      <div className={s.page} data-testid="music-section-account">
        <Card titleAs="h2" title={t('music.onboard.title')} note={t('music.onboard.lead')} notePlacement="below">
          <ol className={s.steps} data-testid="music-onboard-steps">
            {STEPS.map((step, index) => {
              const state = stepStateOf(runtime.setupStage, index)
              return (
                <li key={step.stage} className={s.step} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
                  <StatusDot tone={STEP_TONE[state]} size="sm" />
                  <span className={s.stepText}>
                    <span className={s.stepTitle}>{t(step.titleKey)}</span>
                    <span className={s.stepBody}>{t(step.bodyKey)}</span>
                  </span>
                  <span className={s.stepState}>{t(STEP_LABEL[state])}</span>
                </li>
              )
            })}
          </ol>
        </Card>
        <SetupWizard state={runtime} withHeader={false} />
      </div>
    )
  }
  return <AccountReady runtime={runtime} navigate={navigate} />
}

function AccountReady({ runtime, navigate }: { runtime: MusicRuntimeState; navigate: (id: string) => void }) {
  const t = useT()
  const confirm = useConfirm()
  const setPlayer = useMutation(musicSetupOp('set-player'))
  const logout = useMutation(musicSetupOp('logout'))

  return (
    <div className={s.page} data-testid="music-section-account">
      <Card
        titleAs="h2"
        title={t('music.account.title')}
        actions={
          <Button variant="primary" data-testid="music-account-listen" onClick={() => navigate(MUSIC_DEFAULT_SECTION_ID)}>
            {t('music.account.listen')}
          </Button>
        }
      >
        <p className={s.stationLine}>
          <StatusDot tone="ok" size="sm" />
          <span>{t('music.account.signedIn')}</span>
        </p>
      </Card>

      <Card titleAs="h2" title={t('music.account.playerTitle')} note={t('music.account.playerHint')} notePlacement="below">
        <Segmented<MusicPlayerBackend>
          label={t('music.account.playerTitle')}
          value={runtime.playerBackend}
          disabled={setPlayer.pending}
          aria-busy={setPlayer.pending || undefined}
          data-testid="music-account-player"
          options={[
            { value: 'mpv', label: t('music.account.playHere') },
            { value: 'orpheus', label: t('music.account.playInApp') },
          ]}
          onChange={(player) => {
            if (player !== runtime.playerBackend) void musicSetupOp('set-player').run({ player })
          }}
        />
        {setPlayer.error ? <p className={s.bad}>{setPlayer.error}</p> : null}
      </Card>

      <Card
        note={t('music.account.logoutConfirmBody')}
        notePlacement="below"
        actions={
          <Button
            variant="danger"
            disabled={logout.pending}
            aria-busy={logout.pending || undefined}
            data-testid="music-account-logout"
            onClick={() => {
              void confirm({
                title: t('music.account.logoutConfirmTitle'),
                description: t('music.account.logoutConfirmBody'),
                confirmLabel: t('music.account.logout'),
              }).then((yes) => {
                if (yes) void musicSetupOp('logout').run({})
              })
            }}
          >
            {logout.pending ? t('common.working') : t('music.account.logout')}
          </Button>
        }
      >
        {logout.error ? <p className={s.bad}>{logout.error}</p> : null}
      </Card>
    </div>
  )
}
