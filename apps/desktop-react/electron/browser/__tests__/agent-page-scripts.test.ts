// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { READ_PAGE_SCRIPT, focusScript, inspectScript, inspectedFrom, prepareClickScript, scriptClickScript, scriptTypeScript, selectScript, valueScript } from '../agent-page.js'

/** 真跑页内脚本(happy-dom 里):脚本是字符串,语法错、找错元素只有跑起来才看得出。 */
const run = (code: string): unknown => (0, eval)(code)

beforeEach(() => {
  document.body.innerHTML = `
    <form id="f">
      <input id="name" placeholder="昵称">
      <input id="pw" type="password" placeholder="密码">
      <select id="city"><option value="bj">北京</option><option value="sh">上海</option></select>
      <button id="go">发布</button>
      <button id="plain" type="button">展开</button>
    </form>
    <button id="like" aria-pressed="false" aria-label="赞"></button>
    <div id="box" contenteditable="true"></div>`
  run(READ_PAGE_SCRIPT)
})

const refOf = (id: string): string => document.getElementById(id)?.getAttribute('data-onething-ref') ?? ''

describe('第二期的页内脚本', () => {
  it('read 给按钮、输入框都编了号,inspect 按编号交回元素事实', () => {
    const go = inspectedFrom(run(inspectScript(refOf('go'))))
    expect(go).toMatchObject({ missing: false, element: { tag: 'button', name: '发布', submits: true, inForm: true, editable: false } })
    const plain = inspectedFrom(run(inspectScript(refOf('plain'))))
    expect(plain).toMatchObject({ element: { submits: false } })
    const pw = inspectedFrom(run(inspectScript(refOf('pw'))))
    expect(pw).toMatchObject({ element: { inputType: 'password', secret: true, editable: true } })
    const like = inspectedFrom(run(inspectScript(refOf('like'))))
    expect(like).toMatchObject({ element: { name: '赞', pressed: 'false', inForm: false } })
    const city = inspectedFrom(run(inspectScript(refOf('city'))))
    expect(city).toMatchObject({ element: { tag: 'select', options: ['北京', '上海'] } })
    expect(inspectedFrom(run(inspectScript('e999')))).toEqual({ missing: true })
  })

  it('没给编号时看当前焦点;没有焦点答 element null', () => {
    expect(inspectedFrom(run(inspectScript(null)))).toEqual({ missing: false, element: null, paymentPage: false })
    ;(document.getElementById('name') as HTMLInputElement).focus()
    expect(inspectedFrom(run(inspectScript(null)))).toMatchObject({ element: { tag: 'input', editable: true } })
  })

  it('有卡号输入框的页算支付页', () => {
    document.body.insertAdjacentHTML('beforeend', '<input id="cc" autocomplete="cc-number">')
    expect(inspectedFrom(run(inspectScript(refOf('go'))))).toMatchObject({ paymentPage: true, element: { paymentPage: true } })
  })

  it('focus 全选、兜底写值、读值', () => {
    const input = document.getElementById('name') as HTMLInputElement
    input.value = '旧的'
    expect(run(focusScript(refOf('name'), true))).toEqual({ value: '旧的' })
    expect(document.activeElement).toBe(input)
    let fired = 0
    input.addEventListener('input', () => { fired += 1 })
    expect(run(scriptTypeScript(refOf('name'), '新的', true))).toEqual({ ok: true })
    expect(input.value).toBe('新的')
    expect(fired).toBe(1)
    run(scriptTypeScript(refOf('name'), '!', false))
    expect(run(valueScript(refOf('name')))).toEqual({ value: '新的!' })
  })

  it('select 按文字或 value 选,没有就答 noOption', () => {
    const city = document.getElementById('city') as HTMLSelectElement
    let changed = 0
    city.addEventListener('change', () => { changed += 1 })
    expect(run(selectScript(refOf('city'), '上海'))).toMatchObject({ ok: true })
    expect(city.value).toBe('sh')
    expect(run(selectScript(refOf('city'), 'bj'))).toMatchObject({ ok: true })
    expect(city.value).toBe('bj')
    expect(changed).toBe(2)
    expect(run(selectScript(refOf('city'), '火星'))).toEqual({ noOption: true })
    expect(run(selectScript(refOf('go'), '北京'))).toEqual({ notSelect: true })
  })

  it('click 的准备与兜底:找不到答 missing,el.click() 真点到', () => {
    expect(run(prepareClickScript('e999'))).toEqual({ missing: true })
    let clicks = 0
    document.getElementById('plain')?.addEventListener('click', () => { clicks += 1 })
    expect(run(scriptClickScript(refOf('plain')))).toEqual({ ok: true })
    expect(clicks).toBe(1)
  })
})
