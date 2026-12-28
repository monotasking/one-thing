import { useMemo } from 'react'
import { settingKey, ENABLED_SETTING_KEY, type ExtensionsBackend } from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { useT } from '../../i18n'
import { openExternal } from '../../platform/open-external'
import { IconButton } from '../../ui/IconButton'
import { CopyButton } from '../../ui/CopyButton'
import { ExternalLink } from '../../components/icons'
import { Row, RowEmpty, RowGroup } from '../../ui/RowGroup'
import { useExtensionSection } from './extension-section'
import { fieldWordsOf } from './extension-words'
import { SettingsBlock } from './SettingsPage'
import { SettingsSchemaForm } from './SettingsSchemaForm'
import { settingsFieldsOf } from './settings-schema-fields'
import s from './SettingsLayout.module.css'

export function ApiSpyPanel() {
  const backend = extensionsBackend()
  return backend ? <ApiSpyBody backend={backend} /> : null
}

function ApiSpyBody({ backend }: { backend: ExtensionsBackend }) {
  const t = useT()
  const { data, error, commit } = useExtensionSection(backend, 'api-spy')
  const fields = useMemo(() => (data ? settingsFieldsOf(data.schema, fieldWordsOf(t, 'api-spy'), [ENABLED_SETTING_KEY]) : []), [data, t])
  if (!data) return <p className={s.quiet} role="status">{error ?? t('apiSpy.loading')}</p>

  const enabled = data.value.enabled === true
  const port = typeof data.value.port === 'number' ? data.value.port : 0
  const base = port > 0 ? `http://127.0.0.1:${port}` : null
  const addresses = base === null ? [] : [{ name: 'OpenAI', url: `${base}/v1` }, { name: 'Anthropic', url: base }]
  return (
    <div className={s.stack} data-testid="api-spy-panel">
      <SettingsSchemaForm fields={fields} value={data.value} source={backend.patchSetting} pendingKeyOf={(key) => settingKey('api-spy', key)} commit={commit} />
      {enabled ? <SettingsBlock
        title={t('apiSpy.addresses')}
        actions={
          <IconButton icon={ExternalLink} label={t('apiSpy.open')} data-testid="api-spy-open" disabled={base === null} onClick={() => { if (base !== null) void openExternal(`${base}/`) }} />
        }
      >
        <RowGroup>
          {base === null ? <RowEmpty>{t('apiSpy.randomPort')}</RowEmpty> : null}
          {addresses.map(({ name, url }) => (
            <Row key={name} label={name}>
              <span className={`${s.mono} ${s.value}`}>{url}</span>
              <CopyButton text={url} label={t('apiSpy.copyOf', { name })} />
            </Row>
          ))}
        </RowGroup>
      </SettingsBlock> : null}
    </div>
  )
}
