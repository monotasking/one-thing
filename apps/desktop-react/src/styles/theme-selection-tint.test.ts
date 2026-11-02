import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const stylesheet = (name: string) =>
  readFileSync(path.join(__dirname, name), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')

const declaration = (css: string, token: string) => new RegExp(`${token}:([^;]+);`).exec(css)?.[1] ?? ''

describe('主题角色表带 selTint 时,选中改叠那个颜色', () => {
  it.each([
    ['theme-bridge.css', '--st-sel'],
    ['theme-bridge.css', '--st-sel-hover'],
    ['palette.css', '--surface-2-sel'],
    ['palette.css', '--surface-2-sel-hover'],
  ])('%s 的 %s 先读 --role-sel-tint', (file, token) => {
    expect(declaration(stylesheet(file), token)).toContain('var(--role-sel-tint,')
  })
})
