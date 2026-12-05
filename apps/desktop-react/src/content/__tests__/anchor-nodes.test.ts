import { afterEach, describe, expect, it } from 'vitest'
import { scanAnchorNodes } from '../anchor-nodes'

/** 一行账本消息:与 `ChatStream` 一样挂 `data-message-id`。 */
function landedRow(parent: HTMLElement, id: string): HTMLElement {
  const row = document.createElement('article')
  row.setAttribute('data-message-id', id)
  parent.appendChild(row)
  return row
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('scanAnchorNodes', () => {
  it('只收挂着 data-message-id 的节点', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    landedRow(el, 'a')
    el.appendChild(document.createElement('article'))
    expect([...scanAnchorNodes(el).keys()]).toEqual(['a'])
  })
})
