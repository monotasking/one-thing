import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * 项目抽屉的几何与动效(10-25 方案一)只有样式表说得出,jsdom 不排版 —— 守在样式表源文本上(剥注释后判)。
 * 量出来的那一半(真的挤 / 真的盖 / 收着时零宽零边框)在 `gate:next-sessions` ⑫。
 */
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const read = (rel: string) => strip(readFileSync(path.join(__dirname, rel), 'utf-8'))
const block = (css: string, selector: string) => css.slice(css.indexOf(selector)).split('}')[0]
const tokens = read('../../styles/tokens.css')
const motion = read('../../styles/motion.css')
const drawer = read('ProjectDrawer.module.css')
const frame = read('../../content/session-asides.module.css')
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()

describe('挤还是盖:判据是会话叶自己的宽', () => {
  it('`@container` 条件里的字面量与 tokens 那一格是同一个数(条件里写不了 var())', () => {
    const below = token('project-drawer-overlay-below')
    expect(below).toBe('892px')
    const queries = [...drawer.matchAll(/@container session-aside \(width < (\d+)px\)/g)].map((m) => `${m[1]}px`)
    expect(queries).toEqual([below])
  })

  it('那个容器是会话叶外框里聊天区与抽屉那一行', () => {
    const row = block(frame, '.row {')
    expect(row).toMatch(/container-type:\s*inline-size/)
    expect(row).toMatch(/container-name:\s*session-aside/)
  })

  it('盖住形:绝对定位贴右边、带 --sh-3 的影子', () => {
    const overlay = drawer.slice(drawer.indexOf('@container session-aside'))
    expect(block(overlay, '.drawer {')).toMatch(/position:\s*absolute/)
    expect(block(overlay, '.drawer[data-open] {')).toMatch(/var\(--sh-3\)/)
  })
})

describe('收着就不占地方', () => {
  it('收着:宽 0、那一条边线透明;开着:宽 = --project-drawer-w(360)', () => {
    const closed = block(drawer, '.drawer {')
    expect(closed).toMatch(/width:\s*0;/)
    expect(closed).toMatch(/box-shadow:\s*inset var\(--bw-1\) 0 0 transparent/)
    expect(block(drawer, '.drawer[data-open] {')).toMatch(/width:\s*var\(--project-drawer-w\)/)
    expect(token('project-drawer-w')).toBe('360px')
  })
})

describe('动效只借动效表里已有的那几档(动效档归零的名单里都有它们)', () => {
  it('宽 = --dur-land 减速、身子淡入 --dur-enter 并从右边移进 --project-drawer-shift(16)、翻页 --dur-settle', () => {
    expect(block(drawer, '.drawer {')).toMatch(/width var\(--dur-land\) var\(--ease-out\)/)
    const inner = block(drawer, '.inner {')
    expect(inner).toMatch(/opacity var\(--dur-enter\) var\(--ease-out\)/)
    expect(inner).toMatch(/translateX\(var\(--project-drawer-shift\)\)/)
    expect(token('project-drawer-shift')).toBe('16px')
    expect(drawer).toMatch(/transform var\(--dur-settle\) var\(--ease\)/)
    const none = motion.slice(motion.indexOf(":root[data-motion-tier='none']"))
    for (const dur of ['--dur-land', '--dur-enter', '--dur-settle']) {
      expect(none.split('}')[0]).toMatch(new RegExp(`${dur}:\\s*0ms`))
    }
  })

  it('组件样式表里没有字面的时长与颜色(容器条件那一个 px 除外)', () => {
    const body = drawer.replace(/@container[^{]*\{/, '')
    expect(body).not.toMatch(/\d+ms\b/)
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
    expect(body.replace(/translateX\(100%\)/g, '')).not.toMatch(/\b\d+px\b/)
  })
})
