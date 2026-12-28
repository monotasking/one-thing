import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { createMutation, createQueryFamily } from '../../../data/kernel'
import type { ProviderSettingsBackend, ProviderSettingsLive, ServiceCredential, ServiceProvider } from '../../../data/provider-settings'
import { useStageStore } from '../../../stage/store'
import { ServiceKeys } from '../ServiceKeys'
import { ServiceUsage } from '../ServiceUsage'

const openExternal = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../../platform/open-external', async (original) => ({ ...(await original<object>()), openExternal }))

const MASKED = `${'•'.repeat(17)} 0001`

const acme: ServiceProvider = {
  id: 'acme', name: 'Acme', family: 'acme', kind: 'apiKey', balance: true, billing: 'metered', settings: null, enabled: true, configured: false,
  listed: true, baseUrl: null, custom: null, shown: null, modelList: null,
}

const keyOf = (id: string, last4: string, extra: Partial<Extract<ServiceCredential, { kind: 'apiKey' }>> = {}): ServiceCredential => ({ kind: 'apiKey', id, providerId: 'acme', label: null, last4, disabled: false, ...extra })

function backendWith(keys: readonly ServiceCredential[], live: Partial<ProviderSettingsLive> = {}) {
  const spies = {
    addKey: vi.fn(async () => true),
    updateKey: vi.fn(async () => true),
    revealKey: vi.fn(async (): Promise<string | null> => 'sk-old-0001'),
    moveKey: vi.fn(async () => {}),
    checkBalance: vi.fn(async () => {}),
    removeCredential: vi.fn(async () => {}),
  }
  const credentials = createQueryFamily<readonly ServiceCredential[]>('test.credentials', async () => keys)
  const backend = {
    ...spies,
    credentials,
    live: createStore<ProviderSettingsLive>(() => ({ flows: {}, balances: {}, checking: {}, poolErrors: {}, ...live })),
    keyWrites: createMutation<void, void>('test.keys', { run: async () => {} }),
    poolKey: (id: string) => `pool:${id}`,
    rowKey: (id: string) => `row:${id}`,
  } as unknown as ProviderSettingsBackend
  return { backend, spies, ready: () => credentials.get('default').ensure() }
}

async function showKeys(keys: readonly ServiceCredential[], live?: Partial<ProviderSettingsLive>, member = acme) {
  const made = backendWith(keys, live)
  await made.ready()
  render(
    <>
      <ServiceKeys backend={made.backend} spaceId="default" member={member} />
      <ServiceUsage backend={made.backend} spaceId="default" member={member} />
    </>,
  )
  return made.spies
}

const fieldOf = (id: string) => screen.getByTestId(`pool-row-field-${id}`).querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')!

beforeEach(() => useStageStore.setState({ locale: 'zh' }))
afterEach(() => {
  cleanup()
  openExternal.mockClear()
})

describe('ServiceKeys:密钥就在原地改', () => {
  it('平时是一串点加尾号;点进去还是它、整串选中;直接打字就是换一把,回车存', async () => {
    const spies = await showKeys([keyOf('k1', '0001')])
    const input = fieldOf('k1')
    expect(input.value).toBe(MASKED)
    fireEvent.mouseDown(input)
    expect([document.activeElement, input.value, input.selectionStart, input.selectionEnd]).toEqual([input, MASKED, 0, MASKED.length])
    fireEvent.change(input, { target: { value: ' sk-new-0002 ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(spies.updateKey).toHaveBeenCalledWith('default', 'acme', 'k1', { secret: 'sk-new-0002' }))
    await waitFor(() => expect(fieldOf('k1').value).toBe(MASKED))
  })

  it('没存上:打的字还在', async () => {
    const spies = await showKeys([keyOf('k1', '0001')])
    spies.updateKey.mockResolvedValueOnce(false)
    fireEvent.change(fieldOf('k1'), { target: { value: 'sk-new' } })
    fireEvent.click(screen.getByTestId('pool-row-field-k1-save'))
    await waitFor(() => expect(spies.updateKey).toHaveBeenCalled())
    expect(fieldOf('k1').value).toBe('sk-new')
  })

  it('眼睛:点了才去取原文,可以改其中几个字;没改就没有保存;点别处就藏起来,下次再看要重新取', async () => {
    const spies = await showKeys([keyOf('k1', '0001')])
    expect(spies.revealKey).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('pool-row-field-k1-reveal'))
    await waitFor(() => expect(fieldOf('k1').value).toBe('sk-old-0001'))
    expect(fieldOf('k1').tagName).toBe('TEXTAREA')
    fireEvent.click(screen.getByTestId('pool-row-field-k1-save'))
    expect(spies.updateKey).not.toHaveBeenCalled()
    fireEvent.blur(fieldOf('k1'))
    expect(fieldOf('k1').value).toBe(MASKED)
    fireEvent.click(screen.getByTestId('pool-row-field-k1-reveal'))
    await waitFor(() => expect(spies.revealKey).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(fieldOf('k1').value).toBe('sk-old-0001'))
    fireEvent.change(fieldOf('k1'), { target: { value: 'sk-old-0009' } })
    fireEvent.keyDown(fieldOf('k1'), { key: 'Enter' })
    await waitFor(() => expect(spies.updateKey).toHaveBeenCalledWith('default', 'acme', 'k1', { secret: 'sk-old-0009' }))
  })

  it('取不到原文就还是那串点;Esc 丢掉打了一半的字', async () => {
    const spies = await showKeys([keyOf('k1', '0001')])
    spies.revealKey.mockResolvedValueOnce(null)
    fireEvent.click(screen.getByTestId('pool-row-field-k1-reveal'))
    await waitFor(() => expect(spies.revealKey).toHaveBeenCalled())
    expect(fieldOf('k1').value).toBe(MASKED)
    fireEvent.change(fieldOf('k1'), { target: { value: 'half' } })
    fireEvent.keyDown(fieldOf('k1'), { key: 'Escape' })
    expect(fieldOf('k1').value).toBe(MASKED)
    expect(spies.updateKey).not.toHaveBeenCalled()
  })

  it('备注离开时存,Esc 不存', async () => {
    const spies = await showKeys([keyOf('k1', '0001', { label: '公司' })])
    const note = screen.getByTestId<HTMLInputElement>('pool-row-note-k1')
    note.focus()
    fireEvent.change(note, { target: { value: '自己' } })
    fireEvent.keyDown(note, { key: 'Escape' })
    expect([note.value, spies.updateKey.mock.calls.length]).toEqual(['公司', 0])
    note.focus()
    fireEvent.change(note, { target: { value: ' 自己 ' } })
    fireEvent.keyDown(note, { key: 'Enter' })
    expect(spies.updateKey).toHaveBeenCalledWith('default', 'acme', 'k1', { label: '自己' })
  })

  it('只有一把时没有拖动把手;两把起能用键盘挪;出错的那把写一个词', async () => {
    await showKeys([keyOf('k1', '0001')])
    expect(screen.queryByTestId('pool-row-handle-k1')).toBeNull()
    cleanup()
    const spies = await showKeys([keyOf('k1', '0001', { inUse: true }), keyOf('k2', '0002', { failure: { fault: 'invalid', at: 0 } })])
    fireEvent.keyDown(screen.getByTestId('pool-row-handle-k1'), { key: 'ArrowDown' })
    expect(spies.moveKey).toHaveBeenCalledWith('default', 'acme', 'k1', 1)
    expect(screen.getByTestId('pool-row-status-k2').textContent).toBe('无效')
    expect(screen.queryByTestId('pool-row-status-k1')).toBeNull()
  })

  it('密钥还没读到时写「状态未知」,不说可以不填,也不给输入框', () => {
    const { backend } = backendWith([])
    render(<ServiceKeys backend={backend} spaceId="default" member={{ ...acme, configured: true }} />)
    expect(screen.getByText('状态未知')).toBeTruthy()
    expect(screen.queryByText('可以不填')).toBeNull()
    expect(screen.queryByTestId('service-key-new')).toBeNull()
  })

  it('一把都没有就直接给输入框;不用密钥也能用的写「可以不填」', async () => {
    const spies = await showKeys([])
    const input = screen.getByPlaceholderText('粘贴密钥')
    fireEvent.change(input, { target: { value: 'sk-1' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(spies.addKey).toHaveBeenCalledWith('default', 'acme', 'sk-1', ''))
    cleanup()
    await showKeys([], undefined, { ...acme, configured: true })
    expect(screen.getByPlaceholderText('可以不填')).toBeTruthy()
  })
})

describe('ServiceUsage:只写余额和限额', () => {
  const reading = { state: 'ok' as const, items: [{ currency: 'CNY', total: '0.4' }], available: false, limits: [], topUpUrl: 'https://acme.test/top-up' }

  it('打开就自己查一次;不够用时「去充值」紧跟在余额后面,点了用浏览器打开', async () => {
    const spies = await showKeys([keyOf('k1', '0001', { inUse: true })], { balances: { k1: reading } })
    expect(spies.checkBalance).toHaveBeenCalledWith('default', 'k1')
    expect(screen.getByTestId('service-balance').textContent).toBe('余额¥0.4去充值')
    fireEvent.click(screen.getByTestId('service-top-up'))
    expect(openExternal).toHaveBeenCalledWith('https://acme.test/top-up')
  })

  it('够用就不催充值;限额一档一行;没查过、这家不给查都不画', async () => {
    await showKeys([keyOf('k1', '0001', { inUse: true })], { balances: { k1: { ...reading, items: [], available: true, limits: [{ window: 'fiveHour', percent: 41.6, resetsAt: null }] } } })
    expect(screen.getByTestId('service-limit-fiveHour').textContent).toBe('5 小时42%')
    expect(screen.queryByTestId('service-top-up')).toBeNull()
    cleanup()
    await showKeys([keyOf('k1', '0001', { inUse: true })])
    expect(screen.queryByTestId('service-usage-acme')).toBeNull()
  })
})
