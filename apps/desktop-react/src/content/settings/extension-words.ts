import { isMessageKey, type TFn } from '../../i18n'
import type { SchemaProperty, SettingsFieldWords } from './settings-schema-fields'

export function extensionSummary(t: TFn, id: string): string | undefined {
  const key = `extension.${id}.summary`
  return isMessageKey(key) ? t(key) : undefined
}

export function fieldWordsOf(t: TFn, sectionId: string) {
  return (key: string, prop: SchemaProperty): SettingsFieldWords => {
    const base = `extensionSetting.${sectionId}.${key}`
    const said = (suffix: string) => {
      const full = `${base}.${suffix}`
      return isMessageKey(full) ? t(full) : undefined
    }
    const unit = said('unit')
    if (isMessageKey(base)) {
      const help = said('help')
      return { label: t(base), ...(help ? { help } : {}), ...(unit ? { unit } : {}), option: said }
    }
    if (typeof prop.title === 'string' && prop.title.trim()) {
      return { label: prop.title, ...(typeof prop.description === 'string' ? { help: prop.description } : {}), option: said }
    }
    return {}
  }
}
