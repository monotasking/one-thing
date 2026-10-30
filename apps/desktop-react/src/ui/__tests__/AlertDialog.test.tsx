import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AlertDialog } from '../AlertDialog'
import { Dialog } from '../Dialog'
import { FocusScope } from '../../focus/FocusScope'
import { focusTree } from '../../focus/registry'
import { FocusDispatchHarness } from '../../test/focus-harness'

const read = (file: string) => `\n${readFileSync(path.join(__dirname, file), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const alertCss = read('../AlertDialog.module.css')
const dialogCss = read('../Dialog.module.css')
const tokens = read('../../styles/tokens.css')
const block = (css: string, selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

afterEach(() => {
  focusTree.reset()
})

function Host({ children }: { children: React.ReactNode }) {
  return (
    <FocusScope scope="root">
      {({ scopeProps }) => (
        <div {...scopeProps}>
          <FocusDispatchHarness />
          {children}
        </div>
      )}
    </FocusScope>
  )
}

describe('Dialog 照 vega', () => {
  it('描述经 aria-describedby 关联;右上角缺省有关闭钮,点它关;showClose={false} 时没有', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <Dialog open onClose={onClose} title="Edit profile" description="Make changes here." />,
    )
    const dialog = screen.getByRole('dialog')
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe('Make changes here.')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    rerender(<Dialog open onClose={onClose} title="Edit profile" showClose={false} />)
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  })

  it('宽 448、间距 24、标题 14 中等、描述浅色、遮罩模糊 4、关闭钮离外缘 16', () => {
    expect(tokens).toMatch(/--dialog-w:\s*448px/)
    expect(block(dialogCss, '.panel {')).toMatch(/gap:\s*var\(--sp-5\)/)
    expect(block(dialogCss, '.title {')).toMatch(/font-size:\s*var\(--ctl-fs\)/)
    expect(block(dialogCss, '.title {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block(dialogCss, '.description {')).toMatch(/color:\s*var\(--text-3\)/)
    expect(block(dialogCss, '.scrim {')).toMatch(/backdrop-filter:\s*blur\(var\(--modal-blur\)\)/)
    expect(block(dialogCss, '.close {')).toMatch(/top:\s*calc\(var\(--sp-4\) - var\(--bw-1\)\)/)
  })
})

describe('AlertDialog 照 vega', () => {
  it('role alertdialog,标题与描述各自关联;点遮罩不关,Esc 关;焦点落在页脚第一颗钮', () => {
    const onClose = vi.fn()
    render(
      <Host>
        <AlertDialog
          open
          onClose={onClose}
          title="Are you absolutely sure?"
          description="This action cannot be undone."
          footer={
            <>
              <button type="button">Cancel</button>
              <button type="button">Continue</button>
            </>
          }
        />
      </Host>,
    )
    const dialog = screen.getByRole('alertdialog', { name: 'Are you absolutely sure?' })
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe('This action cannot be undone.')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.mouseDown(screen.getByTestId('alert-dialog-scrim'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('两档宽 512 / 320;标题 18;sm 档居中、页脚两栏;media 64 见方', () => {
    expect(tokens).toMatch(/--alert-dialog-w:\s*512px/)
    expect(tokens).toMatch(/--alert-dialog-w-sm:\s*320px/)
    expect(block(alertCss, ".panel[data-size='sm'] {")).toMatch(/width:\s*var\(--alert-dialog-w-sm\)/)
    expect(block(alertCss, '.title {')).toMatch(/font-size:\s*var\(--fs-headline\)/)
    expect(block(alertCss, ".panel[data-size='sm'] .header {")).toMatch(/text-align:\s*center/)
    expect(block(alertCss, ".panel[data-size='sm'] .footer {")).toMatch(/grid-template-columns:\s*1fr 1fr/)
    expect(tokens).toMatch(/--alert-dialog-media:\s*64px/)
  })
})
