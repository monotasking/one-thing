import { describe, expect, it } from 'vitest'
import { translate, type TFn } from '../i18n'
import { en } from '../i18n/en'
import { zh } from '../i18n/zh'
import { SIDEBAR_ERROR_KEYS, sidebarErrorText } from './sidebar-errors'

/** 新会话列表的错误码转人话(S4-b 笔 5):一张表,中英两份,表里没有的退回后端原话。 */

const tZh: TFn = (key, vars) => translate('zh', key, vars)
const tEn: TFn = (key, vars) => translate('en', key, vars)

describe('sidebarErrorText', () => {
  it('表里有的码说表里那句人话(中英各一份)', () => {
    expect(sidebarErrorText({ code: 'DIR_SENSITIVE', message: 'raw' }, tZh)).toBe(zh['sessionSidebar.error.dirSensitive'])
    expect(sidebarErrorText({ code: 'DIR_SENSITIVE', message: 'raw' }, tEn)).toBe(en['sessionSidebar.error.dirSensitive'])
    expect(sidebarErrorText({ code: 'SESSION_RUNNING', message: 'raw' }, tZh)).toBe(zh['sessionSidebar.error.sessionRunning'])
  })

  it('目录的两族码(加目录的 DIR_* 与换工作目录的 WORKDIR_*)说同一句', () => {
    expect(sidebarErrorText({ code: 'WORKDIR_NOT_FOUND', message: 'a' }, tZh)).toBe(sidebarErrorText({ code: 'DIR_NOT_FOUND', message: 'b' }, tZh))
    expect(sidebarErrorText({ code: 'WORKDIR_NOT_ABSOLUTE', message: 'a' }, tZh)).toBe(sidebarErrorText({ code: 'DIR_NOT_ABSOLUTE', message: 'b' }, tZh))
  })

  it('表里没有的码、没有码(连不上)都退回后端原话,不编', () => {
    expect(sidebarErrorText({ code: 'SOMETHING_NEW', message: '后端原话' }, tZh)).toBe('后端原话')
    expect(sidebarErrorText({ code: null, message: '连不上后端:http://127.0.0.1:1' }, tZh)).toBe('连不上后端:http://127.0.0.1:1')
  })

  it('表上每一把键在中英两份字典里都有', () => {
    for (const key of Object.values(SIDEBAR_ERROR_KEYS)) {
      expect(zh[key], key).toBeTruthy()
      expect(en[key], key).toBeTruthy()
    }
  })
})
