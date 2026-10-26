import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useStageStore } from '../../../stage/store'
import { createMutation } from '../../../data/kernel'
import { CustomProviderDialog } from '../CustomProviderDialog'
import { BaseUrlRow } from '../ModeCard'
import { ProviderRowMenu } from '../ProviderRowMenu'
import { ServiceModelList } from '../ServiceModelList'

/**
 * 「模型服务」新后端那一块面补的四样(刷新型号表、服务地址、自定义端点、在这个工作区启用)在旧页那几件上**按能力画**:
 * 不交那一口就不画那一项;旧页照旧交的那几口画面逐字不变(存量用例守着)。
 */

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

describe('ServiceModelList:卡头一句来处 + 一颗「刷新」', () => {
  it('交了 note 就画那一句,交了 refresh 就画「刷新」并在点的时候叫它;不知道的读数画破折号', () => {
    const onRefresh = vi.fn()
    const action = createMutation<void, void>('test.refresh', { run: async () => {} })
    render(
      <ServiceModelList
        providerId="acme"
        models={[{ providerId: 'acme', id: 'brand-new', contextWindow: null, maxOutput: null, price: null, thinking: { levels: ['off'], fallback: 'off', configured: null } }]}
        subscription={false}
        newSessionModel={null}
        pendingOf={() => false}
        onThinking={vi.fn()}
        onUseForNewSessions={vi.fn()}
        note="型号是从 Acme 拉的,14:03 更新。"
        refresh={{ action, pendingKey: 'list:acme', label: '刷新 Acme 的型号', onRefresh }}
      />,
    )
    expect(screen.getByText('型号是从 Acme 拉的,14:03 更新。')).toBeTruthy()
    fireEvent.click(screen.getByTestId('service-models-refresh-acme'))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('service-model-acme-brand-new').textContent).toContain('上下文 — · 最大输出 — · —')
  })

  it('思考那一格只在有得选时画:不思考的、总在思考只有一档的不画;能选的列「跟着模型(缺省档)」加声明的那几档', () => {
    const think = (levels: Array<'off' | 'low' | 'medium' | 'high'>, fallback: 'off' | 'low' | 'medium' | 'high') => ({ levels, fallback, configured: null })
    render(
      <ServiceModelList
        providerId="acme"
        models={[
          { providerId: 'acme', id: 'plain', contextWindow: null, maxOutput: null, price: null, thinking: think(['off'], 'off') },
          { providerId: 'acme', id: 'always', contextWindow: null, maxOutput: null, price: null, thinking: think(['high'], 'high') },
          { providerId: 'acme', id: 'graded', contextWindow: null, maxOutput: null, price: null, thinking: think(['low', 'high'], 'high') },
        ]}
        subscription={false}
        newSessionModel={null}
        pendingOf={() => false}
        onThinking={vi.fn()}
        onUseForNewSessions={vi.fn()}
      />,
    )
    const comboOf = (id: string) => screen.getByTestId(`service-model-acme-${id}`).querySelector('[role="combobox"]')
    expect(comboOf('plain')).toBeNull()
    expect(comboOf('always')).toBeNull()
    fireEvent.click(comboOf('graded') as HTMLElement)
    expect(screen.getAllByRole('option')).toHaveLength(3)
  })

  it('不交 note 与 refresh 就都不画(旧形)', () => {
    render(<ServiceModelList providerId="acme" models={[]} subscription={false} newSessionModel={null} pendingOf={() => false} onThinking={vi.fn()} onUseForNewSessions={vi.fn()} />)
    expect(screen.queryByTestId('service-models-refresh-acme')).toBeNull()
  })
})

describe('BaseUrlRow:新后端那一块面说「服务地址(选填)」', () => {
  it('交了 text 就用那几句,占位符是官方地址;改了才能存,存的是去掉首尾空白的那一串;交了 error 就地画那一句', () => {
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
        text={{ label: '服务地址(选填)', hint: '留空就用官方地址;用中转站时填它给的地址。', save: '保存服务地址' }}
        onSave={onSave}
      />,
    )
    expect(screen.getByText('服务地址(选填)')).toBeTruthy()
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
        text={{ label: '服务地址(选填)', hint: '留空就用官方地址;用中转站时填它给的地址。', save: '保存服务地址' }}
        error="要填 http:// 或 https:// 开头的网址。"
        onSave={onSave}
      />,
    )
    expect(screen.getByText('要填 http:// 或 https:// 开头的网址。')).toBeTruthy()
  })
})

describe('CustomProviderDialog 的 endpoint 形:只填名字、地址、钥匙', () => {
  it('加的时候三格,没有接口类型 / 自动识别 / 高级 / 默认模型;三格都必填、地址要是 http(s) 网址;改的时候没有钥匙那一格', async () => {
    const onSave = vi.fn(async () => true)
    const { rerender } = render(<CustomProviderDialog shape="endpoint" open onClose={vi.fn()} onSave={onSave} />)
    expect(screen.getByText('添加自定义端点')).toBeTruthy()
    expect(screen.queryByText('接口类型')).toBeNull()
    expect(screen.queryByTestId('custom-provider-advanced')).toBeNull()
    expect(screen.queryByTestId('custom-provider-probe')).toBeNull()
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    expect(await screen.findByText('名字必填')).toBeTruthy()
    fireEvent.change(screen.getByTestId('custom-provider-name'), { target: { value: '中转' } })
    fireEvent.change(screen.getByTestId('custom-provider-base-url'), { target: { value: 'relay.test/v1' } })
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    expect(await screen.findByText('要填 http:// 或 https:// 开头的网址。')).toBeTruthy()
    fireEvent.change(screen.getByTestId('custom-provider-base-url'), { target: { value: 'https://relay.test/v1' } })
    fireEvent.click(screen.getByTestId('custom-provider-submit'))
    expect(await screen.findByText('钥匙必填')).toBeTruthy()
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

describe('CustomProviderDialog 的 endpoint 形:思考怎么开', () => {
  it('一只下拉,缺省「不用思考档」,五种写法用人话写;选了哪一种就随表单交出去;改一个端点时停在它现在那一种', async () => {
    const onSave = vi.fn(async () => true)
    const { rerender } = render(<CustomProviderDialog shape="endpoint" open onClose={vi.fn()} onSave={onSave} />)
    const field = screen.getByTestId('custom-provider-thinking')
    expect(field.textContent).toContain('思考怎么开')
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
  it('自定义端点的行:编辑 / 删除;确认那一句说钥匙一起删', () => {
    render(<ProviderRowMenu familyId="custom-1" label="中转" custom enabled x={0} y={0} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} deleteConfirmLabel="删除后,它的钥匙一起删掉。" />)
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items).toEqual(['编辑这一家', '删除这一家…'])
  })
})
