import { createRef } from 'react'
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import '../../references'
import { ComposerInput } from './ComposerInput'
import type { ComposerInputHandle } from './ComposerInput'
import { projectSegmentsToText } from '../../references/segment'
import type { ResolvedSegment } from '../../references/segment'


function setup() {
  const apiRef = createRef<ComposerInputHandle>()
  const sent: string[] = []
  const sentSegments: ResolvedSegment[][] = []
  const view = render(
    <ComposerInput
      apiRef={apiRef}
      placeholder="说点什么"
      picking={false}
      onToken={() => undefined}
      onMove={() => undefined}
      onPick={() => undefined}
      onEscape={() => undefined}
      onSend={(text, segments) => {
        sent.push(text)
        sentSegments.push(segments)
      }}
    />,
  )
  const box = view.getByTestId('composer-input')
  const api = () => apiRef.current as ComposerInputHandle
  const insert = (kindId: string, ref: unknown, opts?: { argHint?: string }) =>
    act(() => api().insert(kindId, ref, opts))
  return { api, insert, box, sent, sentSegments }
}

const fileRef = (path: string) => ({ kind: 'fileRef', path })
const commandRef = (token: string) => ({ kind: 'command', token })

function put(box: HTMLElement, text: string) {
  box.textContent = text
  const node = box.firstChild
  if (!node) return
  const range = document.createRange()
  range.setStart(node, text.length)
  range.collapse(true)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

describe('insert:命令徽之后恒有一个空格,光标落在它后面', () => {
  it('`/cd` 插完,草稿是 `/cd `(空格在里面),光标停在那个空格之后', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'))

    expect(api().text()).toBe('/cd ')
    expect(api().text().endsWith(' ')).toBe(true)

    const sel = window.getSelection()
    expect(sel?.anchorNode?.nodeType).toBe(Node.TEXT_NODE)
    expect(sel?.anchorNode?.textContent).toBe(' ')
    expect(sel?.anchorOffset).toBe(1)
  })

  it('句中补全:后半截原样跟在空格后面,一个字不丢', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    const node = box.firstChild as Text
    node.textContent = '/cd 之后的话'
    const range = document.createRange()
    range.setStart(node, 3)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)

    insert('command', commandRef('/cd'))
    expect(api().text()).toBe('/cd  之后的话')
  })
})

describe('参数幽灵占位:画在屏幕上,不进草稿,打第一个字就散', () => {
  it('给了 argHint 就挂一枚 —— 屏幕上看得见,`text()` 里一个字都没有', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })

    expect(box.querySelector('[data-arg-ghost]')?.textContent).toBe('<path>')
    expect(box.textContent).toBe('/cd <path>')
    expect(api().text()).toBe('/cd ')
  })

  it('没给 argHint 就一枚都不挂(不收参数的命令)', () => {
    const { api, insert, box } = setup()
    put(box, '/compact')
    insert('command', commandRef('/compact'))
    expect(box.querySelector('[data-arg-ghost]')).toBeNull()
    expect(api().text()).toBe('/compact ')
  })

  it('打第一个字它就散', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })

    const gap = box.querySelector('[data-arg-ghost]')?.previousSibling as Text
    gap.textContent = ' ~'
    const range = document.createRange()
    range.setStart(gap, 2)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    fireEvent.input(box)

    expect(box.querySelector('[data-arg-ghost]')).toBeNull()
    expect(api().text()).toBe('/cd ~')
  })

  it('退格把那个空格吃掉,同样散', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })

    const gap = box.querySelector('[data-arg-ghost]')?.previousSibling as Text
    gap.textContent = ''
    fireEvent.input(box)

    expect(box.querySelector('[data-arg-ghost]')).toBeNull()
    expect(api().text()).toBe('/cd')
  })

  it('光标挪到别处去了(它前面那一节点不再是光标所在),也散', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })

    window.getSelection()?.removeAllRanges()
    fireEvent.input(box)
    expect(box.querySelector('[data-arg-ghost]')).toBeNull()
    expect(api().text()).toBe('/cd ')
  })

  it('铺回一份存下来的稿:幽灵占位不跟着回来(那句提示已经过期)', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })
    const saved = api().html()
    expect(saved).toContain('data-arg-ghost')

    act(() => api().restore(saved))
    expect(box.querySelector('[data-arg-ghost]')).toBeNull()
    expect(api().text()).toBe('/cd ')
  })
})

describe('文件 chip 的展开就在草稿出口', () => {
  it('`text()` 交出的是线上那条 `<ref/>`,一个 `{{file:` 都不许漏出去', () => {
    const { api, insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))

    expect(box.textContent).toContain('a.ts')
    expect(box.textContent).not.toContain('@src/a.ts')
    expect(api().text()).toBe('看看 <ref type="file" path="/repo/src/a.ts"/> ')
    expect(api().text()).not.toContain('{{file:')
  })

  it('存下来的稿里 token 一个字没变(展开只在交出去那条路上)', () => {
    const { api, insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    expect(api().html()).toContain('{{file:/repo/src/a.ts}}')
    expect(box.querySelectorAll('[data-token]')).toHaveLength(1)
  })

  it('`{{page:…}}` 原样交出去 —— 展开只认文件那一种', () => {
    const { api } = setup()
    act(() => api().appendReference('page', { kind: 'pageRef', tabId: 't1' }))
    expect(api().text()).toBe('{{page:t1}} ')
  })
})

describe('回车与发送键读同一口草稿', () => {
  it('回车交出去的是 `text()`,不是 `textContent` —— chip 的位置不许在这条路上丢', () => {
    const { insert, box, sent } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))

    expect(box.textContent).toContain('a.ts')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(sent).toEqual(['看看 <ref type="file" path="/repo/src/a.ts"/> '])
  })

  it('幽灵占位也不走回车那条路出去', () => {
    const { insert, box, sent } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(sent).toEqual(['/cd '])
  })
})


describe('段是真相,文本是投影', () => {
  it('`text()` 逐字等于 `projectSegmentsToText(segments())`', () => {
    const { api, insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    expect(api().text()).toBe(projectSegmentsToText(api().segments()))
  })

  it('段里那一枚是**引用**不是几个字(文字 / 引用 / 文字 三段)', () => {
    const { api, insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    const segs = api().segments()
    expect(segs.map((seg) => seg.kindId)).toEqual([null, 'file', null])
    expect(segs[1].value).toEqual({ kind: 'fileRef', path: '/repo/src/a.ts' })
    expect(segs[0].value).toEqual({ kind: 'text', text: '看看 ' })
    expect(segs[2].value).toEqual({ kind: 'text', text: ' ' })
  })

  it('幽灵占位不进段(它是画出来的一句提示,不是人写的字)', () => {
    const { api, insert, box } = setup()
    put(box, '/cd')
    insert('command', commandRef('/cd'), { argHint: '<path>' })
    expect(box.textContent).toBe('/cd <path>')
    expect(api().segments().map((seg) => seg.kindId)).toEqual(['command', null])
    expect(api().text()).toBe('/cd ')
  })

  it('`restore(html())` 往返:段一格不变,chip 仍是一枚 chip', () => {
    const { api, insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    const before = api().segments()
    const saved = api().html()

    act(() => api().clear())
    expect(api().segments()).toEqual([])

    act(() => api().restore(saved))
    expect(api().segments()).toEqual(before)
    expect(api().text()).toBe('看看 <ref type="file" path="/repo/src/a.ts"/> ')
    expect(box.querySelectorAll('[data-ref]')).toHaveLength(1)
    expect(box.textContent).toContain('a.ts')
  })

  it('退格整枚删:宿主表当场同步,portal 不留在一个已经没了的节点上', () => {
    const { api, insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    expect(box.querySelectorAll('[data-ref]')).toHaveLength(1)
    expect(box.querySelector('[data-ref]')?.childNodes.length).toBeGreaterThan(0)

    box.querySelector('[data-ref]')?.remove()
    fireEvent.input(box)

    expect(box.querySelectorAll('[data-ref]')).toHaveLength(0)
    expect(api().segments().map((seg) => seg.kindId)).toEqual([null])
    expect(api().text()).toBe('看看  ')
  })

  it('`insert` 之后宿主节点里画的是 `ReferenceChip`(不是这只文件自己写的几个字)', () => {
    const { insert, box } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    const host = box.querySelector('[data-ref]') as HTMLElement
    expect(host.dataset.kind).toBe('file')
    expect(host.querySelector('[data-ref-kind="fileRef"]')).toBeTruthy()
    expect(host.querySelector('button')).toBeTruthy()
  })

  it('onSend 交出去的是**同一次读取**的段与句子', () => {
    const { insert, box, sent, sentSegments } = setup()
    put(box, '看看 @a')
    insert('file', fileRef('/repo/src/a.ts'))
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(sent).toEqual(['看看 <ref type="file" path="/repo/src/a.ts"/> '])
    expect(sentSegments[0].map((seg) => seg.kindId)).toEqual([null, 'file', null])
    expect(projectSegmentsToText(sentSegments[0])).toBe(sent[0])
  })
})

describe('输入法组字期间不报 token(S4-b 笔 9,数据层那一侧自述 `quietWhileComposing`)', () => {
  function setupTokens(quietWhileComposing?: boolean) {
    const tokens: Array<string | null> = []
    const view = render(
      <ComposerInput
        apiRef={createRef<ComposerInputHandle>()}
        placeholder="说点什么"
        picking={false}
        onToken={(hit) => tokens.push(hit ? `${hit.trigger}${hit.query}` : null)}
        quietWhileComposing={quietWhileComposing}
        onMove={() => undefined}
        onPick={() => undefined}
        onEscape={() => undefined}
        onSend={() => undefined}
      />,
    )
    return { box: view.getByTestId('composer-input'), tokens }
  }

  it('开着(新后端):`@wj` 还在组字(拼音没选成字)时一次都不报;组字结束(compositionend)那一下按落定的字报一次', () => {
    const { box, tokens } = setupTokens(true)
    put(box, '看看 @w')
    fireEvent.input(box, { isComposing: true })
    put(box, '看看 @wj')
    fireEvent.input(box, { isComposing: true })
    expect(tokens).toEqual([])
    fireEvent.compositionEnd(box)
    expect(tokens).toEqual(['@wj'])
  })

  it('开着时,不在组字照旧每一下都报', () => {
    const { box, tokens } = setupTokens(true)
    put(box, '看看 @a')
    fireEvent.input(box)
    put(box, '看看 @ab')
    fireEvent.input(box)
    expect(tokens).toEqual(['@a', '@ab'])
  })

  it('缺席(旧后端):与从前逐字相同 —— 组字期间每一下照报,compositionend 不多报一次', () => {
    const { box, tokens } = setupTokens()
    put(box, '看看 @w')
    fireEvent.input(box, { isComposing: true })
    put(box, '看看 @wj')
    fireEvent.input(box, { isComposing: true })
    fireEvent.compositionEnd(box)
    expect(tokens).toEqual(['@w', '@wj'])
  })
})
