import type { ContentRef } from '../../workbench/kinds'

export const BROWSER_KIND = 'browser'

export function browserRef(tabId: string): ContentRef {
  return { kind: BROWSER_KIND, key: tabId }
}
