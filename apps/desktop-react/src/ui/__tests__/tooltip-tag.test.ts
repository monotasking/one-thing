import { afterEach, describe, expect, it } from 'vitest'
import { placeTag, stringPath, stringPoints, tagOutline, TAG_HOLE_INSET } from '../tooltip-tag'
import type { TagBox, TagRequest } from '../tooltip-tag'
import { inkUnderPoints } from '../ink-under-points'

const box = (left: number, top: number, width: number, height: number): TagBox => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

const place = (request: Partial<TagRequest> & Pick<TagRequest, 'anchor'>) =>
  placeTag({ bounds: { left: 8, top: 52, right: 992, bottom: 792 }, width: 100, height: 26, ...request })

describe('吊牌落在哪', () => {
  it('侧栏里的行:牌子挂到侧栏右缘之外,绳子拉长去够它', () => {
    const tag = place({ anchor: box(20, 200, 160, 28), landing: { side: 'right', box: box(0, 0, 200, 800) } })
    expect(tag.side).toBe('right')
    expect(tag.left).toBe(218)
  })

  it('顶栏里的按钮:牌子挂到顶栏下面', () => {
    const tag = place({ anchor: box(300, 14, 24, 24), landing: { side: 'bottom', box: box(0, 0, 1000, 52) } })
    expect(tag.side).toBe('bottom')
    expect(tag.top).toBe(70)
  })

  it('输入框里的按钮:牌子挂到输入框上面', () => {
    const tag = place({ anchor: box(300, 740, 24, 24), landing: { side: 'top', box: box(200, 680, 600, 100) } })
    expect(tag.side).toBe('top')
    expect(tag.top + 26).toBeLessThan(680)
  })

  it('离面的边太远就不拉长绳,改挂旁边', () => {
    const tall = place({ anchor: box(300, 740, 24, 24), landing: { side: 'top', box: box(200, 400, 600, 380) } })
    expect(tall.side).toBe('right')
    expect(tall.left).toBe(346)
    const wide = place({ anchor: box(20, 200, 24, 24), landing: { side: 'right', box: box(0, 0, 900, 800) } })
    expect(wide.side).toBe('bottom')
  })

  it('没有面:缺省往下,下面放不下往上', () => {
    expect(place({ anchor: box(300, 300, 24, 24) }).side).toBe('bottom')
    expect(place({ anchor: box(300, 760, 24, 24) }).side).toBe('top')
    expect(place({ anchor: box(300, 300, 24, 24), prefer: 'top' }).side).toBe('top')
    expect(place({ anchor: box(300, 60, 24, 24), prefer: 'top' }).side).toBe('bottom')
  })

  it('贴右边时牌子翻面:孔在右端,仍对准按钮中心', () => {
    const tag = place({ anchor: box(950, 300, 24, 24) })
    expect(tag.mirrored).toBe(true)
    expect(tag.left + tag.hole.x).toBe(962)
    expect(tag.left + 100).toBeLessThanOrEqual(992)
  })

  it.each([
    ['左上角', box(0, 52, 24, 24)],
    ['右上角', box(976, 52, 24, 24)],
    ['左下角', box(0, 776, 24, 24)],
    ['右下角', box(976, 776, 24, 24)],
  ])('%s 也不出界', (_, anchor) => {
    const tag = place({ anchor, width: 260, height: 60 })
    expect(tag.left).toBeGreaterThanOrEqual(8)
    expect(tag.left + 260).toBeLessThanOrEqual(992)
    expect(tag.top).toBeGreaterThanOrEqual(52)
    expect(tag.top + 60).toBeLessThanOrEqual(792)
  })
})

describe('吊牌的线与形', () => {
  const tag = place({ anchor: box(300, 300, 24, 24) })

  it('线从按钮边出发,停在孔里', () => {
    const points = stringPoints(tag)
    expect(points[0]).toEqual(tag.knot)
    expect(points.at(-1)).toEqual(tag.hole)
    expect(tag.hole.x).toBe(TAG_HOLE_INSET)
    expect(stringPath(tag)).toMatch(/^M[\d.-]+ [\d.-]+Q/)
  })

  it('轮廓是一条闭合路径,量不到尺寸也没有 NaN', () => {
    expect(tagOutline(100, 26, false)).toMatch(/^M.*Z$/)
    expect(tagOutline(0, 0, true)).not.toContain('NaN')
  })
})

describe('线下面的字与图标', () => {
  const restore = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')

  afterEach(() => {
    document.body.replaceChildren()
    if (restore) Object.defineProperty(document, 'elementFromPoint', restore)
    else Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('线穿过文本框就整块让开,空处不让', () => {
    const area = document.body.appendChild(document.createElement('textarea'))
    area.getBoundingClientRect = () => ({ ...box(0, 0, 100, 40), x: 0, y: 0, width: 100, height: 40, toJSON: () => '' })
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number) => (x <= 100 ? area : document.body),
    })
    expect(inkUnderPoints([{ x: 50, y: 20 }, { x: 60, y: 20 }])).toHaveLength(1)
    expect(inkUnderPoints([{ x: 200, y: 20 }])).toHaveLength(0)
  })

  it('线穿过按钮里的图标就让开图标那一块', () => {
    document.body.innerHTML = '<button><svg></svg></button>'
    const button = document.body.querySelector('button')!
    const icon = box(10, 10, 16, 16)
    document.body.querySelector('svg')!.getBoundingClientRect = () => ({ ...icon, x: 10, y: 10, width: 16, height: 16, toJSON: () => '' })
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => button })
    expect(inkUnderPoints([{ x: 2, y: 18 }])).toHaveLength(0)
    expect(inkUnderPoints([{ x: 18, y: 18 }])).toHaveLength(1)
  })
})
