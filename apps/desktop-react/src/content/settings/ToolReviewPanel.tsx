import { settingKey, type ExtensionsBackend } from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { useAsyncPending } from '../../data/kernel'
import { useT, type MessageKey } from '../../i18n'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { useExtensionSection } from './extension-section'
import s from './SettingsLayout.module.css'

const REVIEWED_TOOLS: readonly { readonly id: string; readonly labelKey: MessageKey }[] = [
  { id: 'bash', labelKey: 'toolReview.bash' },
  { id: 'edit', labelKey: 'toolReview.edit' },
  { id: 'write', labelKey: 'toolReview.write' },
]

export function ToolReviewPanel() {
  const backend = extensionsBackend()
  return backend ? <ToolReviewBody backend={backend} /> : null
}

function ToolReviewBody({ backend }: { backend: ExtensionsBackend }) {
  const t = useT()
  const { data, error, commit } = useExtensionSection(backend, 'tool-review')
  const saving = useAsyncPending(backend.patchSetting, settingKey('tool-review', 'tools'))
  if (!data) return <p className={s.quiet} role="status">{error ?? t('extensions.loading')}</p>
  const off = data.value.enabled !== true
  const stored = Array.isArray(data.value.tools) ? data.value.tools.filter((one): one is string => typeof one === 'string') : []
  const reviewed = stored.length > 0 ? stored : REVIEWED_TOOLS.map((tool) => tool.id)
  return (
    <RowGroup data-testid="tool-review-panel">
      {REVIEWED_TOOLS.map(({ id, labelKey }) => {
        const on = reviewed.includes(id)
        return (
          <Row key={id} label={t(labelKey)}>
            <Switch
              label={t(labelKey)}
              checked={on}
              dormant={off}
              disabled={saving || (on && reviewed.length === 1)}
              onChange={(next) => void commit('tools', next ? [...reviewed, id] : reviewed.filter((one) => one !== id))}
            />
          </Row>
        )
      })}
    </RowGroup>
  )
}
