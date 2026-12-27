import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/Button'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { Tooltip } from '../../ui/Tooltip'
import { ChevronDown, ChevronRight } from '../../components/icons'
import { FocusScope } from '../../focus/FocusScope'
import { useT, type TFn } from '../../i18n'
import { isGrantablePermissionType, type PermissionAsk } from '../../data/permission-ask'
import type { PermissionChoice } from '@shared/events/session-events'
import type { PermissionResponse } from '@shared/ipc/permissions'
import { BlockView } from '../blocks/BlockView'
import type { BlockCtx } from '../blocks/registry'
import { diffBlockOf } from '../tools/presenters/edit'
import { effectLabel, resourceLine } from './effect-label'
import { ComputerAskPreview, isComputerAskType } from './ComputerAskPreview'
import s from './PermissionCard.module.css'

export const PermissionCard = memo(function PermissionCard({
  ask,
  onRespond,
}: {
  ask: PermissionAsk
  onRespond: (toolCallId: string, decision: PermissionResponse) => void
}) {
  const t = useT()
  const firstKeyRef = useRef<HTMLButtonElement | null>(null)
  const respond = useCallback(
    (decision: PermissionResponse) => onRespond(ask.toolCallId, decision),
    [ask.toolCallId, onRespond],
  )

  const queued = ask.permissionQueued
  const answered = ask.answered
  const effect = effectLabel(t, ask.type)
  const resource = resourceLine(ask.pattern)
  const label = t(queued ? 'permission.queuedLabel' : 'permission.waiting', {
    title: ask.title || effect,
  })

  return (
    <FocusScope
      scope="permission"
      owner={ask.toolCallId}
      restingTarget={() => firstKeyRef.current}
    >
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={s.permCard}
          role="group"
          aria-label={label}
          data-permission-card={ask.toolCallId}
          data-queued={queued || undefined}
          data-answered={answered ? 'true' : undefined}
        >
          
          <Tooltip content={ask.title || effect}>
            <div className={s.title}>{ask.title || effect}</div>
          </Tooltip>
          <div className={s.line}>
            <span className={s.effect}>{effect}</span>
            
            {resource ? <span className={s.resource}>{resource}</span> : null}
          </div>
          {ask.diff ? <PermissionDiff t={t} ask={ask} diff={ask.diff} /> : null}
          {isComputerAskType(ask.type) && !answered ? <ComputerAskPreview title={ask.title} /> : null}
          <PermissionCardFoot
            t={t}
            ask={ask}
            firstKeyRef={firstKeyRef}
            onRespond={respond}
          />
        </div>
      )}
    </FocusScope>
  )
})

function PermissionCardFoot({
  t,
  ask,
  firstKeyRef,
  onRespond,
}: {
  t: TFn
  ask: PermissionAsk
  firstKeyRef: { current: HTMLButtonElement | null }
  onRespond: (decision: PermissionResponse) => void
}) {
  if (ask.permissionQueued) return <div className={s.state}>{t('permission.queued')}</div>
  if (ask.answered) {
    const rejected = ask.answered === 'reject' || ask.answered === 'reject-always'
    return (
      <div className={s.state}>
        {t(rejected ? 'permission.answeredReject' : 'permission.answeredAllow')}
      </div>
    )
  }

  const toolAlways = ask.toolAlways
  const grantable = toolAlways === undefined && isGrantablePermissionType(ask.type)
  if (ask.choices) {
    return (
      <ChoiceKeys
        t={t}
        choices={ask.choices}
        grantable={grantable}
        firstKeyRef={firstKeyRef}
        onRespond={onRespond}
      />
    )
  }
  const scheme = ask.alwaysScope?.scheme
  const alwaysText = toolAlways ? toolAlways.label : scheme ? t('permission.allowAlways', { app: scheme }) : null

  return (
    <div className={s.actions}>
      <Button ref={firstKeyRef} variant="primary" data-permission-decision="once" onClick={() => onRespond('once')}>
        {t('permission.allowOnce')}
      </Button>
      {grantable && (
        <Button data-permission-decision="session" onClick={() => onRespond('session')}>
          {t('permission.allowSession')}
        </Button>
      )}
      {grantable && (
        <Button data-permission-decision="workdir" onClick={() => onRespond('workdir')}>
          {t('permission.allowWorkdir')}
        </Button>
      )}
      
      {alwaysText && (
        <Button data-permission-always={scheme} data-permission-decision="always" onClick={() => onRespond('always')}>
          {alwaysText}
        </Button>
      )}
      <Button variant="danger" data-permission-decision="reject" onClick={() => onRespond('reject')}>
        {t('permission.reject')}
      </Button>
    </div>
  )
}

const CHOICE_ORDER: Record<PermissionChoice['kind'], number> = { once: 0, always: 1, reject: 2, 'reject-always': 3 }
const CHOICE_VARIANT: Record<PermissionChoice['kind'], 'primary' | 'outline' | 'danger'> = {
  once: 'primary',
  always: 'outline',
  reject: 'outline',
  'reject-always': 'danger',
}

function ChoiceKeys({
  t,
  choices,
  grantable,
  firstKeyRef,
  onRespond,
}: {
  t: TFn
  choices: readonly PermissionChoice[]
  grantable: boolean
  firstKeyRef: { current: HTMLButtonElement | null }
  onRespond: (decision: PermissionResponse) => void
}) {
  const sorted = [...choices].sort((a, b) => CHOICE_ORDER[a.kind] - CHOICE_ORDER[b.kind])
  const allow = sorted.filter((choice) => choice.kind === 'once')
  const rest = sorted.filter((choice) => choice.kind !== 'once')
  let first = true
  const takeRef = () => {
    if (!first) return undefined
    first = false
    return firstKeyRef
  }
  const choiceKey = (choice: PermissionChoice) => (
    <Button
      key={choice.id}
      ref={takeRef()}
      variant={CHOICE_VARIANT[choice.kind]}
      data-permission-choice={choice.kind}
      data-permission-decision={choice.kind}
      onClick={() => onRespond(choice.kind)}
    >
      {choice.label}
    </Button>
  )
  return (
    <div className={s.actions}>
      {allow.map(choiceKey)}
      {grantable && (
        <Button ref={takeRef()} data-permission-decision="session" onClick={() => onRespond('session')}>
          {t('permission.allowSession')}
        </Button>
      )}
      {grantable && (
        <Button ref={takeRef()} data-permission-decision="workdir" onClick={() => onRespond('workdir')}>
          {t('permission.allowWorkdir')}
        </Button>
      )}
      {rest.map(choiceKey)}
    </div>
  )
}

function PermissionDiff({ t, ask, diff }: { t: TFn; ask: PermissionAsk; diff: string }) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(false)
  const block = useMemo(
    () => diffBlockOf({ diff, path: ask.path, additions: ask.additions, deletions: ask.deletions }),
    [diff, ask.path, ask.additions, ask.deletions],
  )
  const ctx = useMemo<BlockCtx>(() => ({ messageId: `permission:${ask.permissionId}`, streaming: false }), [ask.permissionId])
  const stat =
    ask.additions !== undefined && ask.deletions !== undefined
      ? t('chat.tool.diffStat', { add: ask.additions, del: ask.deletions })
      : undefined
  return (
    <Fold
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setSeen(true)
      }}
    >
      <FoldTrigger className={s.diffHead} data-permission-diff={open ? 'open' : 'closed'}>
        {open ? (
          <ChevronDown className={s.diffIcon} aria-hidden="true" />
        ) : (
          <ChevronRight className={s.diffIcon} aria-hidden="true" />
        )}
        <span className={s.diffLabel}>{t('permission.diffLabel')}</span>
        {ask.path ? <span className={s.resource}>{ask.path}</span> : null}
        {stat ? <span className={s.diffStat}>{stat}</span> : null}
      </FoldTrigger>
      <FoldBody className={s.diffBody}>{seen ? <BlockView block={block} ctx={ctx} /> : null}</FoldBody>
    </Fold>
  )
}
