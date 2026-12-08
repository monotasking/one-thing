import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SHELL = readFileSync(
  path.join(process.cwd(), 'src/components/AppShell.tsx'),
  'utf-8',
)

describe('AppShell:全局单槽宿主都挂着', () => {
  it('`ConfirmHost` 挂在壳上 —— 会话删除那一问的落点(A2)', () => {
    expect(SHELL).toContain('<ConfirmHost />')
    expect(SHELL).toMatch(/import \{ ConfirmHost \} from '\.\.\/ui\/Dialog'/)
  })

  it('与它同层那两只也在(同一族:一问一答要活过发起它的那块面)', () => {
    expect(SHELL).toContain('<ViewerCloseHost />')
    expect(SHELL).toContain('<ToastHost')
  })
})
