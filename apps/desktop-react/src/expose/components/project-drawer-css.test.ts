import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * 项目抽屉的翻页动效(10-25 方案一)只有样式表说得出,jsdom 不排版 —— 守在样式表源文本上(剥注释后判)。外壳(宽、挤还是盖、
 * 进场)10-26 抬进了库件 `ui/SideDrawer`,它的那几条在 `ui/__tests__/side-drawer-css.test.ts`。
 */
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const read = (rel: string) => strip(readFileSync(path.join(__dirname, rel), 'utf-8'))
const motion = read('../../styles/motion.css')
const drawer = read('ProjectDrawer.module.css')

describe('动效只借动效表里已有的那几档(动效档归零的名单里都有它们)', () => {
  it('外壳是库件 `ui/SideDrawer`(几何与进场在它那份样式表与单测里);这里只剩翻页 --dur-settle', () => {
    expect(drawer).not.toMatch(/^\.drawer\b|^\.inner\b/m)
    expect(drawer).toMatch(/transform var\(--dur-settle\) var\(--ease\)/)
    const none = motion.slice(motion.indexOf(":root[data-motion-tier='none']"))
    expect(none.split('}')[0]).toMatch(/--dur-settle:\s*0ms/)
  })

  it('组件样式表里没有字面的时长与颜色', () => {
    const body = drawer
    expect(body).not.toMatch(/\d+ms\b/)
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
    expect(body.replace(/translateX\(100%\)/g, '')).not.toMatch(/\b\d+px\b/)
  })
})
