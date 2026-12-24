import { useState } from 'react'
import { Check, Clock } from '../components/icons'
import { proposalKey, type AutomationsBackend } from '../data/automations-backend'
import { automationsBackend, useAutomations } from '../data/automations-source'
import { useAsyncPending } from '../data/kernel'
import { useExposeStore } from '../expose/store'
import { useT } from '../i18n'
import { AsyncButton } from '../ui/AsyncButton'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { useCurrentSpaceId } from '../workspace/current'
import { cronOf, planOf, planReady, type AutomationPlan } from './automation-plan'
import type { AutomationProposal } from './automation-proposal'
import { whenText } from './automation-words'
import { FolderButton } from './FolderButton'
import { WhenButton } from './WhenButton'
import s from './ProposalCard.module.css'

export function ProposalCard({ sessionId, baseDir, proposal, declined }: { sessionId: string; baseDir: string | null; proposal: AutomationProposal; declined: boolean }) {
  const t = useT()
  const backend = automationsBackend()
  const { automations, loaded } = useAutomations()
  if (!backend) return null
  const made = automations.find((one) => one.proposal?.callId === proposal.callId && one.proposal.sessionId === sessionId)
  const state = made ? 'created' : declined ? 'declined' : 'asking'
  return (
    <Card className={s.proposal} role="group" aria-label={t('automation.proposal')} data-testid="automation-proposal" data-proposal-state={state}>
      <p className={s.what}>{made?.text ?? proposal.text}</p>
      {made ? (
        <div className={s.line}>
          <Check className={s.done} strokeWidth={2} aria-hidden="true" />
          <span className={s.settled}>{t('automation.createdLine', { when: whenText(made.cron, t) })}</span>
          <Button variant="ghost" data-testid="automation-open" onClick={() => useExposeStore.getState().enterSession(made.sessionId)}>
            {t('automation.open')}
          </Button>
        </div>
      ) : declined ? (
        <div className={s.line}>
          <Clock className={s.off} strokeWidth={1.75} aria-hidden="true" />
          <span className={s.settled}>{t('automation.declined')}</span>
        </div>
      ) : (
        <Asking sessionId={sessionId} baseDir={baseDir} proposal={proposal} backend={backend} ready={loaded} />
      )}
    </Card>
  )
}

function Asking({ sessionId, baseDir, proposal, backend, ready }: { sessionId: string; baseDir: string | null; proposal: AutomationProposal; backend: AutomationsBackend; ready: boolean }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const [plan, setPlan] = useState<AutomationPlan | null>(() => planOf(proposal.cron))
  const [choosing, setChoosing] = useState(false)
  const [workdir, setWorkdir] = useState(baseDir)
  const ref = { sessionId, callId: proposal.callId }
  const key = proposalKey(ref)
  const creating = useAsyncPending(backend.create, key)
  const declining = useAsyncPending(backend.dismiss, key)
  const busy = creating || declining || !ready
  const cron = plan ? (planReady(plan) ? cronOf(plan) : null) : proposal.cron
  return (
    <>
      <div className={s.settings}>
        <WhenButton plan={plan} open={choosing} disabled={busy} onOpenChange={setChoosing} onChange={setPlan} />
        <FolderButton workdir={workdir} disabled={busy} onChange={setWorkdir} />
      </div>
      <div className={s.actions}>
        <AsyncButton
          variant="primary"
          action={backend.create}
          pendingKey={key}
          pendingLabel={t('automation.creating')}
          disabled={busy || cron === null}
          data-testid="automation-proposal-create"
          onClick={() => {
            if (cron !== null) void backend.create.run({ spaceId, text: proposal.text, cron, proposal: ref, ...(workdir === null ? {} : { workdir }) })
          }}
        >
          {t('automation.create')}
        </AsyncButton>
        <AsyncButton
          variant="ghost"
          action={backend.dismiss}
          pendingKey={key}
          pendingLabel={t('automation.declining')}
          disabled={busy}
          data-testid="automation-proposal-decline"
          onClick={() => void backend.dismiss.run(ref)}
        >
          {t('automation.decline')}
        </AsyncButton>
      </div>
    </>
  )
}
