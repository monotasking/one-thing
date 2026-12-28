import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const DECORATION = new Set([
  'src/composer/components/Composer.module.css .modelActionRow:disabled',
  'src/content/FilesPanel.module.css .crumbFold',
  'src/content/FilesPanel.module.css .crumbSep',
  'src/content/FilesPanel.module.css .hintIcon',
  'src/content/blocks/kinds/terminal/Terminal.module.css .prompt',
  'src/content/editing/EditableDoc.module.css .mark',
  'src/content/memory/MemoryPanel.module.css .trendCrosshair',
  'src/content/research/Research.module.css .caret',
  'src/content/research/Research.module.css .queryIcon',
  'src/content/research/Research.module.css .sep',
  'src/content/session-context/SessionContextDrawer.module.css .chevron',
  'src/content/tools/ToolCard.module.css .caret',
  'src/content/tools/ToolCard.module.css .headFailed::before, .headMeta::before',
  'src/content/tools/ToolCard.module.css .prompt',
  "src/expose/components/SessionRow.module.css .glyph[data-row-glyph='none']",
  'src/search/components/SearchPanel.module.css .footSep',
  'src/ui/StatusDot.module.css .idle',
])

function weakestInkUses(): string[] {
  return globSync('src/**/*.module.css').flatMap((file) => {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
      .filter(([, , body]) => body!.includes('var(--text-4)'))
      .map(([, selector]) => `${file} ${selector!.trim().replace(/\s+/g, ' ')}`)
  })
}

describe('文字档位', () => {
  it('--text-4 只给禁用的字、图标和装饰,要读的字最淡用 --text-3', () => {
    expect(weakestInkUses().filter((use) => !DECORATION.has(use))).toEqual([])
  })
})
