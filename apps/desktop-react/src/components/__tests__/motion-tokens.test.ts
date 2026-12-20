import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  ATT_GRACE_MS,
  CARD_FLIP_MS,
  DOCK_HIDE_DELAY_MS,
  DOCK_WAKE_DWELL_MS,
  DUR_MS,
  LAND_MS,
  MUSIC_SPIN_DOWN_MS,
  MUSIC_SPIN_UP_MS,
  NEIGHBOR_MS,
  SETTLE_MS,
  EXIT_MS,
  EXIT_MS_BY_TIER,
  STREAMING_TEXT_MS_BY_TIER,
  FLASH_MS,
  DOCK_LENS_MS,
  DRAWER_MS,
  RELEASE_MS,
  SEND_LAND_MAX_MS,
  SEND_LAND_MS,
  TOAST_LIFE_MS,
  TOC_FLASH_MS,
  TOOLTIP_DELAY_MS,
  ICON_TOOLTIP_DELAY_MS,
} from '../motion'


const stylesDir = path.resolve(__dirname, '../../styles')
const tokensCss = readFileSync(path.join(stylesDir, 'tokens.css'), 'utf-8')
const motionCss = readFileSync(path.join(stylesDir, 'motion.css'), 'utf-8')
const motionCode = motionCss.replace(/\/\*[\s\S]*?\*\//g, '')

function tokenMs(css: string, name: string): number | undefined {
  const match = new RegExp(`${name}\\s*:\\s*([0-9.]+)(ms|s)\\s*;`).exec(css)
  if (!match) return undefined
  const n = Number.parseFloat(match[1])
  return match[2] === 's' ? n * 1000 : n
}

function tierMs(tier: string, name: string): number | undefined {
  const head = `:root[data-motion-tier='${tier}']`
  const at = motionCode.indexOf(head)
  if (at < 0) return undefined
  const block = motionCode.slice(at, motionCode.indexOf('}', at))
  return tokenMs(block, name)
}

describe('JS 侧的时长常量与 tokens.css 逐条相等', () => {
  it.each([
    ['--dur', DUR_MS],
    ['--dur-exit', EXIT_MS],
    ['--dur-release', RELEASE_MS],
    ['--dur-flash', FLASH_MS],
    ['--dur-tooltip-delay', TOOLTIP_DELAY_MS],
    ['--dur-icon-tooltip-delay', ICON_TOOLTIP_DELAY_MS],
    ['--dur-toc-flash', TOC_FLASH_MS],
    ['--dur-att-grace', ATT_GRACE_MS],
    ['--dur-dock-lens', DOCK_LENS_MS],
    ['--dur-dock-hide-delay', DOCK_HIDE_DELAY_MS],
    ['--dur-dock-wake', DOCK_WAKE_DWELL_MS],
    ['--dur-card-flip', CARD_FLIP_MS],
    ['--dur-drawer', DRAWER_MS],
    ['--dur-neighbor', NEIGHBOR_MS],
    ['--dur-settle', SETTLE_MS],
    ['--dur-land', LAND_MS],
    ['--dur-music-spin-up', MUSIC_SPIN_UP_MS],
    ['--dur-music-spin-down', MUSIC_SPIN_DOWN_MS],
  ])('%s', (name, js) => {
    expect(tokenMs(tokensCss, name), `tokens.css 里找不到 ${name}`).toBe(js)
  })

  it('发送落到置顶线的短路时长与拖拽落位共用 --dur-land', () => {
    expect(SEND_LAND_MS).toBe(LAND_MS)
    expect(tokenMs(tokensCss, '--dur-land')).toBe(SEND_LAND_MS)
  })

  it('落位时长的上限不许长出一个 CSS token(它是判据不是时长)', () => {
    expect(SEND_LAND_MAX_MS).toBeGreaterThan(SEND_LAND_MS)
    expect(tokensCss).not.toMatch(/--dur-send-land/)
  })

  it('toast 的三档寿命也是一张表两处写(级别 → ms)', () => {
    expect(tokenMs(tokensCss, '--dur-toast-success')).toBe(TOAST_LIFE_MS.success)
    expect(tokenMs(tokensCss, '--dur-toast-info')).toBe(TOAST_LIFE_MS.info)
    expect(tokenMs(tokensCss, '--dur-toast-warn')).toBe(TOAST_LIFE_MS.warn)
  })
})

describe('名字表与关键帧一一对应', () => {
  const declared = [...motionCode.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]).sort()
  const named = [...motionCode.matchAll(/--kf-[a-z0-9-]+:\s*([\w-]+)\s*;/g)].map((m) => m[1]).sort()

  it('每段 @keyframes 都有一个 --kf-* token 指着它', () => {
    expect(named).toEqual(declared)
  })

  it('名字表里没有指向空气的 token', () => {
    for (const name of named) expect(declared, `--kf-* 指着不存在的 ${name}`).toContain(name)
  })
})

describe('动效档:JS 镜像的那一列与 motion.css 的档位块相等', () => {
  it('standard 就是 tokens.css 的原值(档位块里刻意没有这一档)', () => {
    expect(EXIT_MS_BY_TIER.standard).toBe(tokenMs(tokensCss, '--dur-exit'))
    expect(motionCode).not.toContain("data-motion-tier='standard'")
  })

  it('流式文字的淡入时长三档都与 CSS 相等', () => {
    expect(STREAMING_TEXT_MS_BY_TIER.standard).toBe(tokenMs(tokensCss, '--dur-streaming-text'))
    expect(STREAMING_TEXT_MS_BY_TIER.calm).toBe(tierMs('calm', '--dur-streaming-text'))
    expect(STREAMING_TEXT_MS_BY_TIER.none).toBe(tierMs('none', '--dur-streaming-text'))
  })

  it('calm 的 --dur-exit 与 JS 那一格相等', () => {
    expect(tierMs('calm', '--dur-exit')).toBe(EXIT_MS_BY_TIER.calm)
  })

  it('none 的 --dur-exit 是 0,JS 那一格也是 0', () => {
    expect(tierMs('none', '--dur-exit')).toBe(0)
    expect(EXIT_MS_BY_TIER.none).toBe(0)
  })

  it('calm 只减半那五个装饰时长,--dur 与 --dur-release 一个都不动', () => {
    for (const name of [
      '--dur-enter',
      '--dur-pop',
      '--dur-exit',
      '--dur-hover-fade',
      '--dur-flash',
    ]) {
      expect(tierMs('calm', name), name).toBe(tokenMs(tokensCss, name)! / 2)
    }
    expect(tierMs('calm', '--dur')).toBeUndefined()
    expect(tierMs('calm', '--dur-release')).toBeUndefined()
  })

  it('none 把整张装饰表归 0,而延迟与寿命一格都不碰', () => {
    const decorative = [
      '--dur',
      '--dur-enter',
      '--dur-pop',
      '--dur-exit',
      '--dur-release',
      '--dur-flash',
      '--dur-hover-fade',
      '--dur-toc-flash',
      '--dur-cursor-blink',
      '--dur-drawer',
      '--dur-mode',
      '--dur-att-move',
      '--dur-tool-pulse',
      '--dur-composer-travel',
      '--dur-companion-bob',
      '--dur-tip',
    ]
    for (const name of decorative) expect(tierMs('none', name), name).toBe(0)

    for (const name of [
      '--dur-tooltip-delay',
      '--dur-icon-tooltip-delay',
      '--dur-preview-delay',
      '--dur-att-grace',
      '--dur-dock-wake',
      '--dur-spin',
      '--dur-toast-success',
      '--dur-toast-info',
      '--dur-toast-warn',
    ]) {
      expect(tierMs('none', name), `${name} 属于延迟 / 寿命,不该进 none 的归零表`).toBeUndefined()
    }
  })
})
