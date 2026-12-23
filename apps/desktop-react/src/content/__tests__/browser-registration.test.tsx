import { describe, expect, it } from 'vitest'
import '../kinds/browser'
import '../browser-launcher'
import { contentKindOf, focusIntoScopeOf, isSingletonContent, residencyLevelOf } from '../../workbench/kinds'
import { findItem } from '../../stage/items'
import { stageLauncherOf } from '../../stage/launchers'
import { BROWSER_KIND, browserRef } from '../browser/browser-ref'
import { BROWSER_ITEM_ID } from '../browser-launcher'
import { effectLabel } from '../permission/effect-label'
import { zh } from '../../i18n/zh'
import { en } from '../../i18n/en'


describe('内容种类', () => {
  it('`browser` 在表里,而且那几格自述逐格对上', () => {
    const kind = contentKindOf(BROWSER_KIND)
    expect(kind).toBeTruthy()
    expect(isSingletonContent(browserRef('t1'))).toBe(true)
    expect(residencyLevelOf(browserRef('t1'))).toBe('app')
    expect(focusIntoScopeOf(browserRef('t1'))).toBe('browser')
    expect(kind?.fullable).toBe(true)
    expect(kind?.icon(browserRef('t1'))).toBe('Globe')
    expect(typeof kind?.dispose).toBe('function')
    expect(kind?.beforeClose).toBeUndefined()
  })

  it('读数还没到时标题是字典里那句静态的(活的到了会盖上去)', () => {
    expect(contentKindOf(BROWSER_KIND)?.title(browserRef('t1')).text).toBe(en['item.browser'])
  })
})

describe('浏览器入口', () => {
  it('降格成**启动瓦**:三口都在,而且 `level` 是 app', () => {
    const launcher = stageLauncherOf(BROWSER_ITEM_ID)
    expect(launcher).toBeTruthy()
    expect(typeof launcher?.open).toBe('function')
    expect(typeof launcher?.dragRef).toBe('function')
    expect(launcher?.residentKind).toBe(BROWSER_KIND)
    expect(launcher?.MenuRows).toBeTruthy()
    expect(findItem(BROWSER_ITEM_ID)?.level).toBe('app')
    expect(findItem(BROWSER_ITEM_ID)?.defaultPlacement).toEqual({ kind: 'center' })
  })
})

describe('许可卡', () => {
  it('认得 `browser_navigate` 这一档,而且两本字典成对', () => {
    expect(zh['permission.effect.browser_navigate']).toBeTruthy()
    expect(en['permission.effect.browser_navigate']).toBeTruthy()
    const t = ((key: string) => zh[key as keyof typeof zh]) as never
    expect(effectLabel(t, 'browser_navigate')).toBe(zh['permission.effect.browser_navigate'])
  })

  it('认不出来的效果类**原样显示那个英文枚举**(编一句中文是猜)', () => {
    const t = ((key: string) => zh[key as keyof typeof zh]) as never
    expect(effectLabel(t, 'not_a_real_effect')).toBe('not_a_real_effect')
  })
})
