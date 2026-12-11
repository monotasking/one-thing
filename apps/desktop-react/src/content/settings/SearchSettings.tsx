import { useEffect } from 'react'
import { Button } from '../../ui/Button'
import { Progress } from '../../ui/Progress'
import { Switch } from '../../ui/Switch'
import { Tooltip } from '../../ui/Tooltip'
import { useAsyncPending, useQuery } from '../../data/kernel'
import {
  cancelSemanticModelMutation,
  downloadSemanticModelMutation,
  removeSemanticModelMutation,
  semanticModelPhaseOf,
  semanticPhaseOf,
  semanticSearchQuery,
  semanticStatusPollMs,
  setSemanticSearchEnabledMutation,
  type SemanticModelPhase,
  type SemanticPhase,
} from '../../data/search-settings-source'
import { searchStatusQuery } from '../../data/search-catalog-source'
import type { SearchStatusResponse } from '@shared/ipc/search'
import { formatBytes } from '../../format/quantity'
import { useT } from '../../i18n'
import type { MessageKey, MessageVars, TFn } from '../../i18n'
import shared from './Settings.module.css'
import s from './SearchSettings.module.css'

type VectorErrorKind = NonNullable<SearchStatusResponse['vectorErrorKind']>

type KnownVectorErrorKind = Exclude<VectorErrorKind, 'unknown'>

const FAILED_REASON_KEY: Record<KnownVectorErrorKind, MessageKey> = {
  network: 'search.semanticStatusFailedNetwork',
  runtime: 'search.semanticStatusFailedRuntime',
  model: 'search.semanticStatusFailedModel',
}

const MODEL_FAILED_REASON_KEY: Record<KnownVectorErrorKind, MessageKey> = {
  network: 'search.semanticModelFailedNetwork',
  runtime: 'search.semanticModelFailedRuntime',
  model: 'search.semanticModelFailedFiles',
}

export interface SettingsLine {
  text: string
  detail?: string
}

export function SearchSettings() {
  const t = useT()
  const { data, error } = useQuery(semanticSearchQuery)
  const status = useQuery(searchStatusQuery).data
  const toggling = useAsyncPending(setSemanticSearchEnabledMutation)
  const downloading = useAsyncPending(downloadSemanticModelMutation)
  const cancelling = useAsyncPending(cancelSemanticModelMutation)
  const removing = useAsyncPending(removeSemanticModelMutation)

  useEffect(() => {
    void semanticSearchQuery.ensure()
    void searchStatusQuery.ensure()
  }, [])

  const phase = semanticPhaseOf(data, status)
  const model = semanticModelPhaseOf(status)

  const pollMs = semanticStatusPollMs(phase, model)
  useEffect(() => {
    if (pollMs === undefined) return
    const timer = setInterval(() => void searchStatusQuery.refetch(), pollMs)
    return () => clearInterval(timer)
  }, [pollMs])

  const enabled = data?.enabled === true
  const unsupported = phase === 'unsupported'
  const blockedByModel = !enabled && phase === 'needsModel'

  const line = statusLine(t, phase, model, status)

  return (
    <>
      
      {unsupported ? null : (
        <div className={shared.settingRow} data-testid="search-semantic-model-row">
          <div>
            <div className={shared.settingRowLabel}>{t('search.semanticModelLabel')}</div>
            <div className={shared.settingRowHint}>
              <Line line={modelHint(t, model, status?.model)} />
            </div>
          </div>
          <ModelAction
            t={t}
            model={model}
            enabled={enabled}
            busy={downloading || cancelling || removing}
          />
        </div>
      )}

      
      {!unsupported && model === 'downloading' ? (
        <Progress
          className={s.modelProgress}
          {...(downloadRatio(status?.model) === undefined
            ? {}
            : { value: downloadRatio(status?.model) })}
          label={t('search.semanticModelDownloading')}
        />
      ) : null}

      <div className={shared.settingRow} data-testid="search-semantic-row">
        <div>
          <div className={shared.settingRowLabel}>{t('search.semanticLabel')}</div>
          
          <div className={shared.settingRowHint}>{t('search.semanticHint')}</div>
        </div>
        <Switch
          checked={enabled}
          disabled={!data || unsupported || blockedByModel || toggling}
          onChange={(next) => void setSemanticSearchEnabledMutation.run(next)}
          label={t('search.semanticLabel')}
        />
      </div>

      
      {error ? (
        <div className={shared.settingRowNote}>{`${t('search.semanticLoadFailed')} · ${error}`}</div>
      ) : null}

      
      {line === undefined ? null : (
        <div className={shared.settingRowNote} data-testid="search-semantic-status">
          <Line line={line} />
        </div>
      )}
    </>
  )
}

function Line({ line }: { line: SettingsLine }) {
  if (line.detail === undefined) return <>{line.text}</>
  return (
    <Tooltip content={line.detail}>
      <span className={s.detail}>{line.text}</span>
    </Tooltip>
  )
}

function ModelAction({ t, model, enabled, busy }: {
  t: TFn
  model: SemanticModelPhase
  enabled: boolean
  busy: boolean
}) {
  if (model === 'unknown') return null
  if (model === 'downloading') {
    return (
      <Button
        disabled={busy}
        onClick={() => void cancelSemanticModelMutation.run()}
        data-testid="search-semantic-model-cancel"
      >
        {t('search.semanticModelCancel')}
      </Button>
    )
  }
  if (model === 'ready') {
    const remove = (
      <Button
        variant="danger"
        disabled={enabled || busy}
        onClick={() => void removeSemanticModelMutation.run()}
        data-testid="search-semantic-model-remove"
      >
        {t('search.semanticModelRemove')}
      </Button>
    )
    return enabled
      ? (
        <Tooltip content={t('search.semanticModelRemoveBlocked')}>
          <span className={s.blockedAction}>{remove}</span>
        </Tooltip>
        )
      : remove
  }
  return (
    <Button
      variant={model === 'absent' ? 'primary' : 'outline'}
      disabled={busy}
      onClick={() => void downloadSemanticModelMutation.run()}
      data-testid="search-semantic-model-download"
    >
      {t(model === 'failed' ? 'search.semanticModelRetry' : 'search.semanticModelDownload')}
    </Button>
  )
}

export function modelHint(
  t: TFn,
  model: SemanticModelPhase,
  status: SearchStatusResponse['model'],
): SettingsLine {
  switch (model) {
    case 'unknown':
      return { text: t('search.semanticModelUnknown') }
    case 'absent':
      return {
        text: status?.totalBytes === undefined
          ? t('search.semanticModelAbsent')
          : t('search.semanticModelAbsentSize', { size: formatBytes(status.totalBytes) }),
      }
    case 'downloading': {
      const loaded = formatBytes(status?.loadedBytes ?? 0)
      const total = status?.totalBytes
      const ratio = downloadRatio(status)
      return {
        text: total === undefined || ratio === undefined
          ? t('search.semanticModelDownloadingSize', { loaded })
          : t('search.semanticModelDownloadingProgress', {
            loaded,
            total: formatBytes(total),
            percent: Math.round(ratio * 100),
          }),
      }
    }
    case 'ready':
      return {
        text: status?.totalBytes === undefined
          ? t('search.semanticModelReady')
          : t('search.semanticModelReadySize', { size: formatBytes(status.totalBytes) }),
      }
    case 'failed':
      return renderLine(t, failureMessage(
        MODEL_FAILED_REASON_KEY,
        'search.semanticModelFailed',
        'search.semanticModelFailedReason',
        status?.error,
        status?.errorKind,
      ))
  }
}

export interface LineMessage {
  key: MessageKey
  vars?: MessageVars
  detail?: string
}

export function failureMessage(
  table: Record<KnownVectorErrorKind, MessageKey>,
  bare: MessageKey,
  withReason: MessageKey,
  reason: string | undefined,
  kind: VectorErrorKind | undefined,
): LineMessage {
  const known = kind === undefined || kind === 'unknown' ? undefined : table[kind] ?? undefined
  const raw = reason === undefined || reason.length === 0 ? undefined : reason
  if (known !== undefined) return raw === undefined ? { key: known } : { key: known, detail: raw }
  return raw === undefined ? { key: bare } : { key: withReason, vars: { reason: raw } }
}

function renderLine(t: TFn, message: LineMessage): SettingsLine {
  const text = message.vars === undefined ? t(message.key) : t(message.key, message.vars)
  return message.detail === undefined ? { text } : { text, detail: message.detail }
}

export function downloadRatio(status: SearchStatusResponse['model']): number | undefined {
  const total = status?.totalBytes
  if (total === undefined || total <= 0) return undefined
  return Math.min(1, (status?.loadedBytes ?? 0) / total)
}

export function statusMessage(
  phase: SemanticPhase,
  model: SemanticModelPhase,
  vectorPending: number | undefined,
  vectorError?: string,
  vectorErrorKind?: VectorErrorKind,
): LineMessage | undefined {
  switch (phase) {
    case 'unknown':
      return model === 'unknown' ? undefined : { key: 'search.semanticStatusUnknown' }
    case 'unsupported':
      return { key: 'search.semanticStatusUnsupported' }
    case 'needsModel':
      return { key: 'search.semanticStatusNeedsModel' }
    case 'disabled':
      return undefined
    case 'starting':
      return { key: 'search.semanticStatusStarting' }
    case 'embedding':
      return vectorPending === undefined || vectorPending <= 0
        ? { key: 'search.semanticStatusEmbedding' }
        : { key: 'search.semanticStatusEmbeddingCount', vars: { count: vectorPending } }
    case 'ready':
      return { key: 'search.semanticStatusReady' }
    case 'failed':
      return failureMessage(
        FAILED_REASON_KEY,
        'search.semanticStatusFailed',
        'search.semanticStatusFailedReason',
        vectorError,
        vectorErrorKind,
      )
  }
}

function statusLine(
  t: TFn,
  phase: SemanticPhase,
  model: SemanticModelPhase,
  status: SearchStatusResponse | undefined,
): SettingsLine | undefined {
  const message = statusMessage(
    phase,
    model,
    status?.vectorPending,
    status?.vectorError,
    status?.vectorErrorKind,
  )
  return message === undefined ? undefined : renderLine(t, message)
}
