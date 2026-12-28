import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useStageStore } from '../../../stage/store'
import { createMutation } from '../../../data/kernel'
import type { ServiceModel } from '../../../data/provider-settings'
import { CustomProviderDialog } from '../CustomProviderDialog'
import { BaseUrlRow } from '../ModeCard'
import { ProviderRowMenu } from '../ProviderRowMenu'
import { ServiceModelList } from '../ServiceModelList'

/**
 * 「模型服务」新后端那一块面补的四样(刷新型号表、服务地址、自定义端点、在这个工作区启用)在旧页那几件上**按能力画**:
 * 不交那一口就不画那一项;旧页照旧交的那几口画面逐字不变(存量用例守着)。新后端那一块面的说明句(列表从哪来、服务地址
 * 留空怎样、端点三格怎么填)收在标签旁的「?」里(10-26 文案规矩):屏上只有那枚「?」,说明的字不在屏上。
 */

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

const modelOf = (id: string, extra: Partial<ServiceModel> = {}): ServiceModel => ({
  providerId: 'acme', id, contextWindow: null, maxOutput: null, price: null, reads: { image: false, document: false }, tools: true, draws: false,
  thinking: { levels: ['off'], fallback: 'off', configured: null }, ...extra,
})

describe('ServiceModelList:一行只写名字和突出的能力,点开才是详情', () => {
  const listOf = (models: readonly ServiceModel[], extra: Partial<ComponentProps<typeof ServiceModelList>> = {}) => (
    <ServiceModelList providerId="acme" models={models} billing="metered" first={() => false} pendingOf={() => false} onThinking={vi.fn()} {...extra} />
  )
  const openSheet = (id: string) => {
    fireEvent.click(screen.getByTestId(`service-model-details-${id}`))
    return screen.getByTestId(`service-model-sheet-${id}`)
  }

  it('行上只写看图、生成图片、不能用工具;普通模型什么都不写;一次只展开一个', () => {
    render(listOf([modelOf('plain'), modelOf('eyes', { reads: { image: true, document: true } }), modelOf('painter', { tools: false, draws: true })]))
    const textOf = (id: string) => screen.getByTestId(`service-model-acme-${id}`).textContent
    expect([textOf('plain'), textOf('eyes'), textOf('painter')]).toEqual(['plain', 'eyes看图', 'painter不能用工具 · 生成图片'])
    expect(openSheet('eyes').textContent).toContain('看图、读 PDF、用工具')
    openSheet('painter')
    expect(screen.queryByTestId('service-model-sheet-eyes')).toBeNull()
  })

  it('价格:有缓存价就多几列,输入长了换价就多一行;标价 0 写免费;不知道就说没有填;订阅不写价格', () => {
    const price = { input: 2, output: 10, cacheRead: 0.2, longContext: [{ aboveInputTokens: 200_000, input: 4, output: 15, cacheRead: 0.4 }] }
    const { rerender } = render(listOf([modelOf('m', { price })]))
    const table = openSheet('m').querySelector('table')!
    const cells = [...table.rows].map((row) => [...row.cells].map((cell) => cell.textContent))
    expect(cells).toEqual([
      ['每百万 token', '输入', '缓存命中', '输出'],
      ['≤ 200k', '$2', '$0.2', '$10'],
      ['> 200k', '$4', '$0.4', '$15'],
    ])
    rerender(listOf([modelOf('m', { price: { input: 0, output: 0 } })]))
    expect(screen.getByTestId('service-model-sheet-m').textContent).toContain('免费')
    rerender(listOf([modelOf('m')]))
    expect(screen.getByTestId('service-model-sheet-m').textContent).toContain('没有填价格')
    rerender(listOf([modelOf('m', { price })], { billing: 'plan' }))
    expect(screen.getByTestId('service-model-sheet-m').querySelector('table')).toBeNull()
  })

  it('思考档只在有得选时画:缺省那一项加声明的几档', () => {
    const think = (levels: ServiceModel['thinking']['levels']) => ({ levels, fallback: levels.at(-1)!, configured: null })
    const onThinking = vi.fn()
    render(listOf([modelOf('always', { thinking: think(['high']) }), modelOf('graded', { thinking: think(['low', 'high']) })], { onThinking }))
    expect(openSheet('always').querySelector('[role="combobox"]')).toBeNull()
    fireEvent.click(openSheet('graded').querySelector('[role="combobox"]')!)
    expect(screen.getAllByRole('option')).toHaveLength(3)
    fireEvent.click(screen.getAllByRole('option')[1]!)
    expect(onThinking).toHaveBeenCalledWith('graded', 'low')
  })

  const orderOf = () => screen.getAllByTestId(/^service-model-acme-/).map((row) => row.getAttribute('data-testid')?.replace('service-model-acme-', ''))
  const shownOf = (models: readonly string[]) => ({ models, defaultModel: models[0] ?? null, onShown: vi.fn(), onDefault: vi.fn() })

  it('打开时勾着的排前面;点勾只换勾、不挪行;默认那一型写「默认」,别的行上能设为默认;只剩一个时去不掉', () => {
    const shown = shownOf(['b', 'c'])
    const first = (id: string) => id !== 'a'
    const models = ['a', 'b', 'c'].map((id) => modelOf(id))
    const { rerender } = render(listOf(models, { shown, first }))
    expect(orderOf()).toEqual(['b', 'c', 'a'])
    expect(screen.getByTestId('service-model-acme-b').textContent).toContain('默认')
    expect(screen.queryByTestId('service-model-set-default-b')).toBeNull()
    fireEvent.click(screen.getByTestId('service-model-set-default-c'))
    expect(shown.onDefault).toHaveBeenCalledWith('c')
    fireEvent.click(screen.getByRole('checkbox', { name: '在模型选择器里显示 a' }))
    expect(shown.onShown).toHaveBeenCalledWith('a', true)
    rerender(listOf(models, { shown: shownOf(['c']), first }))
    expect(orderOf()).toEqual(['b', 'c', 'a'])
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '在模型选择器里显示 c' }).disabled).toBe(true)
  })

  it('模型多了才有搜索框,搜不到写一句;有状态就写在标题下面', () => {
    const models = Array.from({ length: 12 }, (_one, index) => modelOf(`m-${index}`))
    const { rerender } = render(listOf(models, { note: '连不上 Acme' }))
    expect(screen.getByRole('status').textContent).toBe('连不上 Acme')
    fireEvent.change(screen.getByTestId('service-models-search-acme'), { target: { value: 'M-11' } })
    expect(orderOf()).toEqual(['m-11'])
    fireEvent.change(screen.getByTestId('service-models-search-acme'), { target: { value: 'zzz' } })
    expect(screen.getByText('没有匹配的模型')).toBeTruthy()
    rerender(listOf(models.slice(0, 3)))
    expect(screen.queryByTestId('service-models-search-acme')).toBeNull()
  })
})

describe('BaseUrlRow:新后端那一块面说「服务地址」,留空怎样收进「?」', () => {
  it('交了 text 就用那几句(说明只在「?」里),占位符是官方地址;改了才能存,存的是去掉首尾空白的那一串;交了 error 就地画那一句', () => {
    const onSave = vi.fn()
    const action = createMutation<void, void>('test.address', { run: async () => {} })
    const { rerender } = render(
      <BaseUrlRow
        providerId="acme"
        dialOwned={false}
        custom={false}
        stored=""
        fallback="https://api.acme.test"
        pending={{ action, key: 'address:acme' }}
        text={{ label: '服务地址', help: '留空就用官方地址;用中转站时填它给的地址。', save: '保存服务地址' }}
        onSave={onSave}
      />,
    )
    expect(screen.getByText('服务地址')).toBeTruthy()
    expect(screen.queryByText('留空就用官方地址;用中转站时填它给的地址。')).toBeNull()
    expect(screen.getByRole('button', { name: '说明' })).toBeTruthy()
    const input = screen.getByPlaceholderText('https://api.acme.test') as HTMLInputElement
    const save = screen.getByLabelText('保存服务地址') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(input, { target: { value: '  https://relay.test/v1  ' } })
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledWith('https://relay.test/v1')
    rerender(
      <BaseUrlRow
        providerId="acme"
        dialOwned={false}
        custom={false}
        stored=""
        fallback="https://api.acme.test"
        pending={{ action, key: 'address:acme' }}
        text={{ label: '服务地址', help: '留空就用官方地址;用中转站时填它给的地址。', save: '保存服务地址' }}
        error="要填 http:// 或 https:// 开头的网址。"
        onSave={onSave}
      />,
    )
    expect(screen.getByText('要填 http:// 或 https:// 开头的网址。')).toBeTruthy()
  })
})

describe('CustomProviderDialog 的 endpoint 形:只填名字、地址、密钥', () => {
  it('加的时候三格,没有接口类型 / 自动识别 / 高级 / 默认模型;三格的说明只在「?」里;三格都必填、地址要是 http(s) 网址;改的时候没有密钥那一格', async () => {
    const onSave = vi.fn(async () => true)
    const { rerender } = render(<CustomProviderDialog shape="endpoint" open onClose={vi.fn()} onSave={onSave} />)
    expect(screen.getByText('添加自定义端点')).toBeTruthy()
    expect(screen.queryByText('接口类型')).toBeNull()
    expect(screen.queryByTestId('custom-provider-advanced')).toBeNull()
    expect(screen.queryByTestId('custom-provider-probe')).toBeNull()
    expect(screen.queryByText('填到 /v1 这一级,不带 /chat/completions。')).toBeNull()
    expect(screen.getAllByRole('button', { name: '说明' })).toHaveLength(3)
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    expect(await screen.findByText('名字必填')).toBeTruthy()
    fireEvent.change(screen.getByTestId('custom-provider-name'), { target: { value: '中转' } })
    fireEvent.change(screen.getByTestId('custom-provider-base-url'), { target: { value: 'relay.test/v1' } })
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    expect(await screen.findByText('要填 http:// 或 https:// 开头的网址。')).toBeTruthy()
    fireEvent.change(screen.getByTestId('custom-provider-base-url'), { target: { value: 'https://relay.test/v1' } })
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    expect(await screen.findByText('密钥必填')).toBeTruthy()
    fireEvent.change(screen.getByTestId('custom-provider-key'), { target: { value: 'sk-relay' } })
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: '中转', baseUrl: 'https://relay.test/v1', apiKey: 'sk-relay' })))
    rerender(
      <CustomProviderDialog
        shape="endpoint"
        open
        editingId="custom-1"
        initial={{ name: '中转', description: '', dialect: 'custom-openai', baseUrl: 'https://relay.test/v1', apiKey: '', model: '', modelsUrl: '', headers: [] }}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    )
    expect(screen.getByText('编辑这个端点')).toBeTruthy()
    expect(screen.queryByTestId('custom-provider-key')).toBeNull()
  })
})

describe('CustomProviderDialog 的 endpoint 形:思考参数', () => {
  it('一只下拉,缺省「不用思考档」,五种写法用人话写;选了哪一种就随表单交出去;改一个端点时停在它现在那一种', async () => {
    const onSave = vi.fn(async () => true)
    const { rerender } = render(<CustomProviderDialog shape="endpoint" open onClose={vi.fn()} onSave={onSave} />)
    const field = screen.getByTestId('custom-provider-thinking')
    expect(field.textContent).toContain('思考参数')
    const trigger = field.querySelector('[role="combobox"]') as HTMLElement
    expect(trigger.textContent).toBe('不用思考档')
    fireEvent.click(trigger)
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual([
      '不用思考档',
      'OpenAI 式(reasoning_effort,分关、低、中、高)',
      '千问式(enable_thinking,只有开关)',
      '智谱、Kimi、DeepSeek、豆包式(thinking.type,只有开关)',
      '自己部署的 vLLM、SGLang(chat_template_kwargs,只有开关)',
    ])
    fireEvent.click(screen.getByRole('option', { name: '千问式(enable_thinking,只有开关)' }))
    fireEvent.change(screen.getByTestId('custom-provider-name'), { target: { value: '本机千问' } })
    fireEvent.change(screen.getByTestId('custom-provider-base-url'), { target: { value: 'http://127.0.0.1:8000/v1' } })
    fireEvent.change(screen.getByTestId('custom-provider-key'), { target: { value: 'sk-local' } })
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: '本机千问', thinkingWire: 'enable_thinking' })))
    rerender(
      <CustomProviderDialog
        shape="endpoint"
        open
        editingId="custom-1"
        initial={{ name: '中转', description: '', dialect: 'custom-openai', baseUrl: 'https://relay.test/v1', apiKey: '', model: '', modelsUrl: '', headers: [], thinkingWire: 'thinking_type' }}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    )
    expect(screen.getByTestId('custom-provider-thinking').querySelector('[role="combobox"]')?.textContent).toBe('智谱、Kimi、DeepSeek、豆包式(thinking.type,只有开关)')
  })

  it('旧页那一形(manifest)没有这一格', () => {
    render(<CustomProviderDialog open onClose={vi.fn()} onSave={vi.fn(async () => true)} />)
    expect(screen.queryByTestId('custom-provider-thinking')).toBeNull()
  })
})

describe('ProviderRowMenu:不交「启用 / 停用」那一口就不画那一项;删除的后果那一句可以换', () => {
  it('自定义端点的行:编辑 / 删除;确认那一句说密钥一起删', () => {
    render(<ProviderRowMenu familyId="custom-1" label="中转" custom enabled x={0} y={0} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} deleteConfirmLabel="删除后,它的密钥一起删掉。" />)
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items).toEqual(['编辑这一家', '删除这一家…'])
  })

  it('内置的行交了 onRemove 就画「从列表移除」,一点就调', () => {
    const onRemove = vi.fn()
    render(<ProviderRowMenu familyId="kimi" label="Kimi" custom={false} enabled x={0} y={0} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole('menuitem', { name: '从列表移除' }))
    expect(onRemove).toHaveBeenCalledOnce()
  })
})
