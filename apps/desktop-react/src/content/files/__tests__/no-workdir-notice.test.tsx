import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NoWorkdirNotice } from '../NoWorkdirNotice'
import { t } from '../../../i18n'
import { useSessionsSource } from '../../../data/sessions-source'
import { configureDialogPort } from '../../../data/dialog-port'
import { settleBackendKind } from '../../../platform/backend-kind'


const SESSION = 'sess-1'

describe('NoWorkdirNotice · 绑定行的 Field 横排档', () => {
  beforeEach(() => {
    useSessionsSource.setState({ setWorkingDirectory: vi.fn(async () => ({ ok: true as const })) })
    configureDialogPort({ showOpen: async () => ({ canceled: true, filePaths: [], unavailable: true }) })
  })

  async function openBindRow() {
    render(<NoWorkdirNotice sessionId={SESSION} t={t} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('files.bind') }))
    })
  }

  it('名字走一条只念不看的真 label —— 点标签也能聚焦,读屏软件照旧念得出', async () => {
    await openBindRow()
    const input = screen.getByRole('textbox', {
      name: t('files.bindPlaceholder'),
    }) as HTMLInputElement
    const label = document.querySelector(`label[for="${input.id}"]`) as HTMLLabelElement
    expect(label.className).toBe('visually-hidden')
    expect(label.textContent).toBe(t('files.bindPlaceholder'))
  })

  it('形由 Field 的横排档给,名牌 data-testid 仍落在同一个根上', async () => {
    await openBindRow()
    const row = screen.getByTestId('files-bind-row')
    expect(row.className).toMatch(/_inline_/)
    expect(row.querySelector('label')).toBeTruthy()
  })

  it('一出现就把光标放进那个输入框', async () => {
    await openBindRow()
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
  })

  it('绑不上:错误经 error 槽关联到输入框(aria-describedby + aria-invalid)', async () => {
    useSessionsSource.setState({
      setWorkingDirectory: vi.fn(async () => ({ ok: false as const, error: 'sandbox root' })),
    })
    await openBindRow()
    const input = screen.getByRole('textbox') as HTMLInputElement
    fireEvent.change(input, { target: { value: '/nope' } })
    fireEvent.click(screen.getByRole('button', { name: t('common.confirm') }))

    await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'))
    const describedBy = input.getAttribute('aria-describedby') as string
    const errorNode = document.getElementById(describedBy) as HTMLElement
    expect(errorNode.textContent).toBe(`${t('files.bindFailed')}sandbox root`)
  })
})

describe('NoWorkdirNotice · 「绑定…」先开系统目录选择器', () => {
  function mount() {
    render(<NoWorkdirNotice sessionId={SESSION} t={t} />)
  }
  async function clickBind() {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('files.bind') }))
    })
  }

  it('挑到了直接绑,不展开输入行;对话框要的是「选目录」', async () => {
    const setWorkingDirectory = vi.fn(async () => ({ ok: true as const }))
    useSessionsSource.setState({ setWorkingDirectory })
    const showOpen = vi.fn(async () => ({ canceled: false, filePaths: ['/work/picked'] }))
    configureDialogPort({ showOpen })
    mount()
    await clickBind()
    expect(showOpen).toHaveBeenCalledWith(
      expect.objectContaining({ properties: expect.arrayContaining(['openDirectory']) }),
    )
    expect(setWorkingDirectory).toHaveBeenCalledWith(SESSION, '/work/picked')
    expect(screen.queryByTestId('files-bind-row')).toBeNull()
  })

  it('用户取消:什么都不做,也不追一行输入', async () => {
    const setWorkingDirectory = vi.fn(async () => ({ ok: true as const }))
    useSessionsSource.setState({ setWorkingDirectory })
    configureDialogPort({ showOpen: async () => ({ canceled: true, filePaths: [] }) })
    mount()
    await clickBind()
    expect(setWorkingDirectory).not.toHaveBeenCalled()
    expect(screen.queryByTestId('files-bind-row')).toBeNull()
  })

  it('挑的路径绑不上:落到输入行,路径填好、后端原话跟在后面', async () => {
    useSessionsSource.setState({
      setWorkingDirectory: vi.fn(async () => ({ ok: false as const, error: 'sandbox root' })),
    })
    configureDialogPort({ showOpen: async () => ({ canceled: false, filePaths: ['/nope'] }) })
    mount()
    await clickBind()
    const input = screen.getByRole('textbox') as HTMLInputElement
    expect(input.value).toBe('/nope')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('sandbox root')).toBeTruthy()
  })
})

describe('NoWorkdirNotice · 连着的后端不许后补工作目录(S4-d)', () => {
  afterEach(() => settleBackendKind('legacy'))

  it('新后端下只说事实,不画「绑定…」', () => {
    settleBackendKind('next')
    render(<NoWorkdirNotice sessionId={SESSION} t={t} />)
    expect(screen.getByTestId('files-no-workdir').textContent).toContain(t('files.rootFallback'))
    expect(screen.queryByRole('button', { name: t('files.bind') })).toBeNull()
  })
})
