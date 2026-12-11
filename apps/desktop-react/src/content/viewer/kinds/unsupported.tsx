import { useT } from '../../../i18n'
import type { MessageKey } from '../../../i18n'
import { formatBytes } from '../../../format/quantity'
import { registerViewer, disposeRegistrations } from '../registry'
import type { ViewerBodyProps } from '../registry'
import { HonestState } from '../HonestState'

const FAILURE_LABELS: Record<'denied' | 'missing' | 'failed', MessageKey> = {
  denied: 'viewer.denied',
  missing: 'viewer.missing',
  failed: 'viewer.failed',
}

function UnsupportedBody({ file, onReveal }: ViewerBodyProps) {
  const t = useT()
  if (file.kind === 'oversize') {
    return (
      <HonestState
        name={file.name}
        title={t('viewer.oversize', { limit: formatBytes(file.limit) })}
        note={formatBytes(file.size)}
        onReveal={onReveal}
      />
    )
  }
  if (file.kind === 'error') {
    return (
      <HonestState
        name={file.name}
        title={t(FAILURE_LABELS[file.failure])}
        note={file.error}
        onReveal={onReveal}
      />
    )
  }
  const size = file.kind === 'binary' ? file.size : undefined
  return (
    <HonestState
      name={file.name}
      title={t('viewer.binary')}
      note={size === undefined ? undefined : formatBytes(size)}
      onReveal={onReveal}
    />
  )
}

registerViewer(
  {
    id: 'unsupported',
    match: (file) => file.kind === 'binary' || file.kind === 'oversize' || file.kind === 'error',
    Body: UnsupportedBody,
  },
  { fallback: true },
)

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ viewers: ['unsupported'] }))
}
