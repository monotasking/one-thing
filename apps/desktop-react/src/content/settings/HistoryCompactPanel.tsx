import { settingKey, type ExtensionsBackend } from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { useAsyncPending } from '../../data/kernel'
import { useT } from '../../i18n'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { useExtensionSection } from './extension-section'
import s from './SettingsLayout.module.css'

const SESSION_KINDS = ['chat', 'coding', 'project'] as const

type CompactWay = 'summary' | 'index'

export function HistoryCompactPanel() {
  const backend = extensionsBackend()
  return backend ? <HistoryCompactBody backend={backend} /> : null
}

function HistoryCompactBody({ backend }: { backend: ExtensionsBackend }) {
  const t = useT()
  const { data, error, commit } = useExtensionSection(backend, 'history-compact')
  const saving = useAsyncPending(backend.patchSetting, settingKey('history-compact', 'strategy'))
  if (!data) return <p className={s.quiet} role="status">{error ?? t('extensions.loading')}</p>
  const strategy = (data.value.strategy ?? {}) as Partial<Record<(typeof SESSION_KINDS)[number], CompactWay>>
  return (
    <RowGroup data-testid="history-compact-panel">
      {SESSION_KINDS.map((kind, index) => (
        <Row key={kind} label={t(`agentRules.kind.${kind}`)} {...(index === 0 ? { help: t('historyCompact.wayHelp') } : {})}>
          <Segmented<CompactWay>
            label={t(`agentRules.kind.${kind}`)}
            value={strategy[kind] ?? 'summary'}
            disabled={saving}
            options={[
              { value: 'summary', label: t('historyCompact.summary') },
              { value: 'index', label: t('historyCompact.index') },
            ]}
            onChange={(way) => void commit('strategy', { ...strategy, [kind]: way })}
          />
        </Row>
      ))}
    </RowGroup>
  )
}
