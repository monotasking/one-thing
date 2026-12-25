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
  providers: [{ id: 'fake', name: 'Fake', family: 'fake', balance: false, billing: 'metered', settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, enabled: true }],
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
  const open = async (enabled = true) => {
    await act(async () => { render(<ToolCallPanel enabled={enabled} />) })
    await waitFor(() => expect(screen.getByTestId('tool-call-panel')).toBeTruthy())
  }

  it('拉真实服务商 / 模型 / 思考档;每个用它的扩展一行,各有自己的模型与思考', async () => {
    await open()
    expect(screen.getByRole('combobox', { name: '服务商' }).textContent).toContain('Fake')
    expect(screen.getByRole('combobox', { name: '模型' }).textContent).toContain('fake-1')
    expect(screen.getByRole('combobox', { name: '自动标题的模型' }).textContent).toContain('跟默认')
    expect(screen.getByRole('combobox', { name: '工具前审查的模型' }).textContent).toContain('fake-1')
    expect(screen.getByRole('combobox', { name: '工具前审查的思考' }).textContent).toContain('思考 低')
  })

  it('改一格就写,带着详情头那颗开关此刻的值', async () => {
    await open(false)
    fireEvent.click(screen.getByRole('combobox', { name: '思考' }))
    await act(async () => void fireEvent.click(screen.getByRole('option', { name: '高' })))
    await waitFor(() => expect(vi.mocked(saveToolCallDefaults)).toHaveBeenCalledWith('default', expect.objectContaining({ enabled: false, thinking: 'high' })))
  })
})
