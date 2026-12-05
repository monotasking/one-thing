import { describe, expect, it } from 'vitest'
import { ICON_SLOTS as CONTRACT_SLOTS } from '@onething/contract/icons'
import { ICON_SLOTS as SHELL_SLOTS } from '../file-icons'

describe('图标槽位:契约与旧壳各一份(旧壳不能 import 契约),由这条逐字对上', () => {
  it('两边五个槽位名字一字不差', () => {
    expect(SHELL_SLOTS).toEqual(CONTRACT_SLOTS)
  })
})
