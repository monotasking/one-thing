import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveToolCallDefaults } from '../../../data/next/tool-call-next'
import { useStageStore } from '../../../stage/store'
import { ToolCallPanel } from '../ToolCallPanel'

const facts = vi.hoisted(() => ({
  settings: { enabled: true, providerId: 'fake', modelId: 'fake-1', thinking: 'off' },
  consumers: [
    {
      id: 'auto-title',
      label: '自动标题',
      description: null,
      override: { providerId: '', modelId: '', thinking: 'inherit' },
      effective: { providerId: 'fake', modelId: 'fake-1', thinking: 'off', source: 'default' },
    },
    {
      id: 'tool-review',
      label: '工具前审查',
      description: null,
      override: { providerId: 'fake', modelId: 'fake-1', thinking: 'low' },
      effective: { providerId: 'fake', modelId: 'fake-1', thinking: 'low', source: 'consumer' },
    },
  ],
  providers: [{ id: 'fake', name: 'Fake', family: 'fake', balance: false, settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, enabled: true }],
  models: [{
    providerId: 'fake',
    id: 'fake-1',
    contextWindow: 8_000,
    maxOutputTokens: 1_000,
    pricePerMillionTokens: { input: 0, output: 0 },
    tokenizer: null,
    thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'off', configured: null },
    inputs: { image: false, document: false },
    source: 'builtin',
    estimated: [],
  }],
}))

vi.mock('../../../data/next/tool-call-next', () => ({
  loadToolCallFacts: vi.fn(async () => facts),
  saveToolCallDefaults: vi.fn(async (_spaceId: string, settings: unknown) => settings),
  saveToolCallConsumer: vi.fn(async (_spaceId: string, consumer: unknown) => consumer),
}))
vi.mock('../../../workspace/current', () => ({ useCurrentSpaceId: () => 'default' }))

beforeEach(() => { useStageStore.setState({ locale: 'zh' }) })
afterEach(() => { cleanup() })

describe('工具调用模型设置面', () => {
  it('拉真实服务商 / 模型 / 思考档;消费者按登记表列出,点开才看它的配置', async () => {
    await act(async () => { render(<ToolCallPanel />) })
    await waitFor(() => expect(screen.getByTestId('tool-call-panel')).toBeTruthy())

    expect(screen.getByText('默认配置')).toBeTruthy()
    expect(screen.getByText('按扩展设置')).toBeTruthy()
    expect(screen.getByText('自动标题')).toBeTruthy()
    expect(screen.getByText('工具前审查')).toBeTruthy()
    // 总配置的两个下拉已经显示真实值:服务商 Fake、模型 fake-1。
    expect(screen.getByText('Fake')).toBeTruthy()
    expect(screen.getByText('fake-1')).toBeTruthy()

    // 默认展开是收起的:点开自动标题才出现它自己的服务商 / 模型 / 思考三格。
    fireEvent.click(screen.getByTestId('tool-call-consumer-toggle-auto-title'))
    expect(screen.getAllByText('服务商').length).toBeGreaterThan(1)
    expect(screen.getAllByText('思考').length).toBeGreaterThan(1)
    expect(screen.getByText('生效:Fake · fake-1')).toBeTruthy()
  })

  it('开关即改即存:点总开关会写 setDefaults', async () => {
    await act(async () => { render(<ToolCallPanel />) })
    await waitFor(() => expect(screen.getByTestId('tool-call-panel')).toBeTruthy())
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(vi.mocked(saveToolCallDefaults)).toHaveBeenCalledWith('default', expect.objectContaining({ enabled: false })))
  })
})
