import { afterEach, expect, it } from 'vitest'
import '../../content/kinds'
import { pairRefOf } from '../../content/kinds/pair-ref'
import { sessionRefOf } from '../../content/session-ref'
import { focusTree } from '../../focus/registry'
import { focusIntoRef } from '../focus-into'
import { refId } from '../kinds'

afterEach(() => {
  focusTree.reset()
  document.body.innerHTML = ''
})

function composerOf(sessionId: string): HTMLElement {
  const box = document.createElement('div')
  box.tabIndex = -1
  document.body.append(box)
  focusTree.register('composer', null, { owner: refId(sessionRefOf(sessionId)) }).setRoot(box)
  return box
}

it('点两条会话并排的那格标签,焦点进左边那条的输入框', () => {
  const left = composerOf('a')
  composerOf('b')
  expect(focusIntoRef(refId(pairRefOf(sessionRefOf('a'), sessionRefOf('b'))))).toBe(true)
  expect(document.activeElement).toBe(left)
})
