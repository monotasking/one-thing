import { isMessageKey, type TFn } from '../i18n'

export function extensionDisplayName(t: TFn, row: { readonly id: string; readonly name?: string }): string {
  const key = `extension.${row.id}.name`
  return isMessageKey(key) ? t(key) : row.name || row.id
}
