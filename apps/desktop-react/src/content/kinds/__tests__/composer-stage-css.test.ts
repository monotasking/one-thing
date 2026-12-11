import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const read = (rel: string) => strip(readFileSync(path.join(__dirname, rel), 'utf-8'))
const block = (css: string, selector: string) => css.slice(css.indexOf(selector)).split('}')[0]

const leaf = read('../ChatLeaf.module.css')
const companion = read('../ComposerCompanion.module.css')

describe('空舞台的位移只在「这一屏已经确定」之后才开', () => {
  it('dock 的基础规则不带 transition,只有 [data-composer-animate] 那一格带', () => {
    expect(block(leaf, '.composerDock {')).not.toMatch(/transition:/)
    expect(block(leaf, '.composerDock[data-composer-animate] {')).toMatch(
      /transition:\s*bottom var\(--dur-composer-travel\)/,
    )
  })

  it('角色的淡入淡出与背后的光晕同样等那一格开关', () => {
    expect(block(companion, '.layer {')).not.toMatch(/transition:/)
    expect(block(companion, '[data-composer-animate] .layer {')).toMatch(/transition:/)
    expect(block(leaf, '.composerDock::before {')).not.toMatch(/transition:/)
    expect(block(leaf, '.composerDock[data-composer-animate]::before {')).toMatch(/transition:\s*opacity/)
  })
})
