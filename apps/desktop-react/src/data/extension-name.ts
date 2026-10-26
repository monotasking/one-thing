import { isMessageKey, type TFn } from '../i18n'

/**
 * 一只扩展在界面上叫什么:字典里有就用字典(`extension.<id>.name`,中英成对),没有就用清单里的名字。
 * 扩展页的行与上下文明细的「来自 X」读的是这同一句,同一只扩展在两处叫同一个名字。
 */
export function extensionDisplayName(t: TFn, row: { readonly id: string; readonly name?: string }): string {
  const key = `extension.${row.id}.name`
  return isMessageKey(key) ? t(key) : row.name || row.id
}
