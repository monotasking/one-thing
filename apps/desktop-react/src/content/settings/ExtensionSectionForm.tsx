import { useMemo } from 'react'
import { settingKey, ENABLED_SETTING_KEY, type ExtensionsBackend } from '../../data/extensions-backend'
import { useT } from '../../i18n'
import { useExtensionSection } from './extension-section'
import { fieldWordsOf } from './extension-words'
import { SettingsSchemaForm } from './SettingsSchemaForm'
import { settingsFieldsOf } from './settings-schema-fields'
import s from './SettingsLayout.module.css'

export function NothingToSet() {
  const t = useT()
  return <p className={s.quiet}>{t('extensions.nothingToSet')}</p>
}

export function ExtensionSectionForm({ backend, id, nameless = 'hide' }: { backend: ExtensionsBackend; id: string; nameless?: 'hide' | 'by-key' }) {
  const t = useT()
  const { data, error, commit } = useExtensionSection(backend, id)
  const fields = useMemo(() => {
    if (!data) return []
    const words = fieldWordsOf(t, id)
    return settingsFieldsOf(data.schema, (key, prop) => ({ ...(nameless === 'by-key' ? { label: key } : {}), ...words(key, prop) }), [ENABLED_SETTING_KEY])
  }, [data, t, id, nameless])
  if (!data) return error ? <p className={`${s.quiet} ${s.danger}`} role="alert">{`${t('extensions.settingsLoadFailed')} · ${error}`}</p> : null
  if (fields.length === 0) return <NothingToSet />
  return <SettingsSchemaForm fields={fields} value={data.value} source={backend.patchSetting} pendingKeyOf={(key) => settingKey(id, key)} commit={commit} />
}
