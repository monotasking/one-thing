// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { READ_PAGE_SCRIPT, elementScript, markScript, markedElementScript, focusScript, pageFrom, inspectScript, inspectedFrom, prepareClickScript, scriptClickScript, scriptTypeScript, selectScript, valueScript } from '../agent-page.js'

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

/** 编号表在(隔离环境的)全局上,不在 DOM 属性上:测试直接查表。 */
const refOf = (id: string): string => {
  const store = (globalThis as { __agentRefs?: { byEl: WeakMap<Element, string> } }).__agentRefs
  const el = document.getElementById(id)
  return (el && store?.byEl.get(el)) ?? ''
}

describe('第二期的页内脚本', () => {
  it('读过的页面上不留 onething 标记:没有 data-onething-ref 属性,没有带 onething 的全局名;元素删掉后编号失效', () => {
    expect(document.querySelectorAll('[data-onething-ref]').length).toBe(0)
    expect(Object.keys(window).filter(key => /onething/i.test(key))).toEqual([])
    const ref = refOf('go')
    expect(ref).toMatch(/^e\d+$/)
    document.getElementById('go')?.remove()
    expect(inspectedFrom(run(inspectScript(ref)))).toEqual({ missing: true })
  })

  it('upload 的一次性属性:挂上、按它找到元素时当场摘掉', () => {
    const attribute = 'data-v-0a1b2c3d'
    expect(run(markScript(refOf('name'), attribute))).toBe(true)
    expect(document.querySelectorAll(`[${attribute}]`).length).toBe(1)
    expect(run(markedElementScript(attribute))).toBe(document.getElementById('name'))
    expect(document.querySelectorAll(`[${attribute}]`).length).toBe(0)
    expect(run(markedElementScript(attribute))).toBeNull()
    expect(run(markScript('e999', attribute))).toBe(false)
  })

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

describe('读页面找得更深、名字更全(12-31)', () => {
  const controls = () => pageFrom(run(READ_PAGE_SCRIPT))?.controls ?? []
  const byName = (name: string) => controls().find((control) => control.name.includes(name))

  it('contenteditable 的几种写法都列出来,标成能输入', () => {
    document.body.innerHTML = `
      <div id="a" contenteditable="" aria-label="空值"></div>
      <div id="b" contenteditable="plaintext-only" aria-label="纯文本"></div>
      <div id="c" contenteditable="false" aria-label="不能编辑"></div>`
    expect(byName('空值')).toMatchObject({ role: 'editor', editable: true })
    expect(byName('纯文本')).toMatchObject({ editable: true })
    expect(byName('不能编辑')).toBeUndefined()
  })

  it('打开着的 shadow DOM 里的输入框列得出、按编号找得到、写得进去', () => {
    document.body.innerHTML = '<x-box id="host"></x-box>'
    const host = document.getElementById('host') as HTMLElement
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<input id="inner" placeholder="搜索">'
    const control = byName('搜索')
    expect(control).toMatchObject({ editable: true })
    const input = shadow.getElementById('inner') as HTMLInputElement
    expect(run(elementScript(control?.ref ?? ''))).toBe(input)
    run(scriptTypeScript(control?.ref ?? '', '猫', true))
    expect(input.value).toBe('猫')
    expect(run(valueScript(control?.ref ?? ''))).toEqual({ value: '猫' })
  })

  it('role=textbox 的外壳:真编辑区在里面一层,写进里面那层', () => {
    document.body.innerHTML = '<div id="shell" role="textbox" aria-label="标题"><span>外壳</span><div id="real" contenteditable="true"></div></div>'
    const shell = byName('标题')
    expect(shell).toMatchObject({ editable: true })
    run(scriptTypeScript(shell?.ref ?? '', '新标题', true))
    expect(run(valueScript(shell?.ref ?? ''))).toEqual({ value: (document.getElementById('real') as HTMLElement).innerText })
    expect(inspectedFrom(run(inspectScript(shell?.ref ?? '')))).toMatchObject({ element: { editable: true } })
  })

  it('没有名字的输入框借旁边的字;已有内容写在后面;能输入的标出来', () => {
    document.body.innerHTML = '<div><span>字号</span><input id="size" value="16"></div><button>保存</button>'
    expect(byName('字号')).toMatchObject({ editable: true, name: '字号 [已有内容:16]' })
    expect(byName('保存')).toMatchObject({ editable: false })
  })

  it('藏起来的选文件框也列出来(upload 直接对它)', () => {
    document.body.innerHTML = '<input type="file" id="f" style="display:none" aria-label="选图片">'
    expect(byName('选图片')).toMatchObject({ role: 'input:file' })
  })

  it('外壳里包着密码框,inspect 照样判成密码框', () => {
    document.body.innerHTML = '<div id="w" role="textbox" aria-label="口令"><input type="password"></div>'
    const ref = byName('口令')?.ref ?? ''
    expect(inspectedFrom(run(inspectScript(ref)))).toMatchObject({ element: { secret: true } })
  })
})
