import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ChevronLeft,
  ChevronRight,
  ColumnsApart,
  Copy,
  Pencil,
  resolveIcon,
  RotateCcw,
} from '../../components/icons'
import { blockActionIconName } from '../../content/blocks/shell/actions'
import { IconButton } from '../IconButton'

const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
const skin = read('src/ui/IconButton.module.css')
const composer = read('src/composer/components/Composer.module.css')
const motion = read('src/styles/motion.css')

const movers = [...skin.matchAll(/:global\(\.(lucide-[a-z0-9-]+)\)/g)].map((found) => found[1])

afterEach(cleanup)

describe('IconButton 的两种专用外观', () => {
  it('缺省是平底:只有一层浅底,没有影子也不浮起来;实心那颗不挂它', () => {
    const { rerender } = render(<IconButton icon={Copy} label="复制" />)
    expect(screen.getByRole('button').className).toMatch(/flat/)
    expect(screen.getByRole('button').className).not.toMatch(/ink|well/)
    expect(skin).toMatch(/\.btn:hover:not\(:disabled\) \{\s*background: var\(--icon-btn-hover-face, var\(--st-hover\)\);\s*color: var\(--text-1\);\s*\}/)
    rerender(<IconButton icon={Copy} label="复制" solid />)
    expect(screen.getByRole('button').className).not.toMatch(/flat/)
  })

  it('转圈:停下之前把这一圈转完', () => {
    const { rerender } = render(<IconButton icon={RotateCcw} label="刷新" turning />)
    const button = screen.getByRole('button')
    fireEvent.animationIteration(button)
    expect(button.className).toMatch(/turning/)
    rerender(<IconButton icon={RotateCcw} label="刷新" />)
    expect(button.className).toMatch(/turning/)
    fireEvent.animationIteration(button)
    expect(button.className).not.toMatch(/turning/)
  })

  it.each(['ink', 'well'] as const)('look="%s" 只多挂自己那一类', (look) => {
    render(<IconButton icon={Copy} label="复制" look={look} />)
    expect(screen.getByRole('button').className).toContain(look)
    expect(screen.getByRole('button').className).not.toContain(look === 'ink' ? 'well' : 'ink')
  })
})

describe('消息里的图标悬停时自己动', () => {
  it.each([
    ['复制', Copy],
    ['重新生成', RotateCcw],
    ['编辑', Pencil],
    ['对比', ColumnsApart],
    ['上一版', ChevronLeft],
    ['下一版', ChevronRight],
    ['代码块复制', resolveIcon(blockActionIconName({ verb: 'copy' } as never, false))],
    ['代码块看源码', resolveIcon(blockActionIconName({ verb: 'view-source' } as never, false))],
    ['代码块下载', resolveIcon(blockActionIconName({ verb: 'download' } as never, false))],
    ['代码块放大', resolveIcon(blockActionIconName({ verb: 'zoom' } as never, false))],
    ['代码块运行', resolveIcon(blockActionIconName({ verb: 'run' } as never, false))],
    ['代码块更多', resolveIcon('Ellipsis')],
    ['在浏览器打开来源', resolveIcon('Globe')],
  ])('%s 有自己的动作', (label, icon) => {
    render(<IconButton icon={icon} label={label} look="ink" />)
    const classes = [...screen.getByRole('button').querySelector('svg')!.classList]
    expect(classes.filter((name) => movers.includes(name)), classes.join(' ')).toHaveLength(1)
  })

  it('动出画框的那一截不被切掉', () => {
    expect(skin).toMatch(/\.ink \.icon \{\s*overflow: visible;/)
  })

  it('没有底色,动画关掉的档位不留时长', () => {
    expect(skin).toMatch(/\.ink:is\([^{]*\{\s*background: transparent;\s*\}/)
    const none = motion.slice(motion.indexOf("[data-motion-tier='none'] {"))
    expect(none).toMatch(/--dur-icon-move: 0ms;/)
  })
})

describe('输入框的按钮往里陷', () => {
  it.each(['statusbar', 'modelPill', 'modePill'])('.%s 与回形针读同一份凹陷', (name) => {
    const rule = composer.slice(composer.indexOf(`.${name}:hover`))
    expect(rule.slice(0, rule.indexOf('}'))).toMatch(
      /background: var\(--hover-well\);\s*box-shadow: var\(--hover-well-shadow\);/,
    )
    expect(skin).toMatch(/\.well:is\([^{]*\{\s*background: var\(--hover-well\);\s*box-shadow: var\(--hover-well-shadow\);/)
  })
})
