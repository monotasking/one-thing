import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ServiceProvider } from '../../../data/provider-settings'
import { useStageStore } from '../../../stage/store'
import { serviceFamiliesOf } from '../../model-services'
import { AddProviderDialog } from '../AddProviderDialog'

const provider = (id: string, name: string, extra: Partial<ServiceProvider> = {}): ServiceProvider => ({
  id, name, family: id, kind: 'apiKey', balance: false, billing: 'metered', settings: null, enabled: false, configured: false, listed: null, baseUrl: null, custom: null, shown: null, modelList: null, ...extra,
})

const FAMILIES = serviceFamiliesOf([provider('kimi', 'Kimi'), provider('openai', 'OpenAI'), provider('chatgpt', 'ChatGPT 订阅', { family: 'openai', kind: 'subscription' })])

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

describe('AddProviderDialog', () => {
  it('一家一行;搜索认得一家里别的接法的名字;回车挑中的是高亮那一行', () => {
    const onPick = vi.fn()
    render(<AddProviderDialog families={FAMILIES} onPick={onPick} onClose={vi.fn()} />)
    expect(screen.getAllByRole('option').map((row) => row.textContent)).toEqual([expect.stringContaining('Kimi'), expect.stringContaining('OpenAI')])
    const search = screen.getByTestId('add-provider-search')
    fireEvent.change(search, { target: { value: 'chatgpt' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith(FAMILIES[1])
    expect(screen.queryByTestId('provider-add-endpoint')).toBeNull()
  })

  it('有钥匙的那几家标「已有密钥」,别的不标', () => {
    render(<AddProviderDialog families={FAMILIES} hasKey={(family) => family.id === 'kimi'} onPick={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByTestId('add-provider-key-kimi').textContent).toBe('已有密钥')
    expect(screen.queryByTestId('add-provider-key-openai')).toBeNull()
  })

  it('搜不到就说没有;交了自定义端点那一口才画那颗钮', () => {
    const onAddEndpoint = vi.fn()
    render(<AddProviderDialog families={FAMILIES} onPick={vi.fn()} onAddEndpoint={onAddEndpoint} onClose={vi.fn()} />)
    fireEvent.change(screen.getByTestId('add-provider-search'), { target: { value: '没有这家' } })
    expect(screen.getByText('没有匹配的服务商')).toBeTruthy()
    fireEvent.click(screen.getByTestId('provider-add-endpoint'))
    expect(onAddEndpoint).toHaveBeenCalled()
  })
})
