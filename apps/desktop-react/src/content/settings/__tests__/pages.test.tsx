import { describe, expect, it } from 'vitest'
import { isValidElement } from 'react'
import {
  DEFAULT_SETTINGS_PAGE,
  SETTINGS_PAGES,
  isSettingsPageId,
  settingsPageOf,
} from '../pages'
import { zh } from '../../../i18n/zh'
import { en } from '../../../i18n/en'

describe('设置页表', () => {
  it('id 不重复', () => {
    const ids = SETTINGS_PAGES.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('缺省页在表上,而且 `isSettingsPageId` 认得表上每一个 id', () => {
    expect(isSettingsPageId(DEFAULT_SETTINGS_PAGE)).toBe(true)
    for (const page of SETTINGS_PAGES) expect(isSettingsPageId(page.id)).toBe(true)
  })

  it('**存档是不可信输入**:认不出的东西一律不是页 id', () => {
    for (const bad of ['nope', '', 'General', 0, null, undefined, {}, ['general']]) {
      expect(isSettingsPageId(bad)).toBe(false)
    }
  })

  it('认不出的 id 落缺省页 —— 屏幕上永远有一页', () => {
    expect(settingsPageOf('nope' as never).id).toBe(DEFAULT_SETTINGS_PAGE)
    for (const page of SETTINGS_PAGES) expect(settingsPageOf(page.id)).toBe(page)
  })

  it('`layout` 只有三档:一栏、两栏吃满、旧五页的表单;两栏的是模型服务、连接器、扩展与 Agent', () => {
    for (const page of SETTINGS_PAGES) expect(['column', 'form', 'fill']).toContain(page.layout)
    expect(SETTINGS_PAGES.filter((p) => p.layout === 'fill').map((p) => p.id)).toEqual(['models', 'connectors', 'extensions', 'agents'])
  })

  it('导航行与页标题共用的那个键,zh / en 都译过(不是拿 key 当文案画)', () => {
    for (const page of SETTINGS_PAGES) {
      expect(zh[page.titleKey], `zh 缺 ${page.titleKey}`).toBeTruthy()
      expect(en[page.titleKey], `en 缺 ${page.titleKey}`).toBeTruthy()
    }
  })

  it('每一行都造得出一个元素', () => {
    for (const page of SETTINGS_PAGES) expect(isValidElement(page.render())).toBe(true)
  })
})
