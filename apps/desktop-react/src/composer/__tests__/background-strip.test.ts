import { describe, expect, it } from 'vitest'
import { t } from '../../i18n'
import type { BackgroundCommandRow } from '../../data/background-commands'
import { backgroundBarOf, backgroundStateText } from '../strips/background'


const row = (number: number, extra: Partial<BackgroundCommandRow> = {}): BackgroundCommandRow => ({
  number, command: `npm run dev -- --port ${3000 + number}`, outputFile: `/tmp/${number}.log`, startedAt: 0, running: true, exitCode: null, signal: null, endedAt: null, ...extra,
})

describe('backgroundBarOf', () => {
  it('还没问到 / 一条都没有:不出现', () => {
    expect(backgroundBarOf(undefined, t)).toBeNull()
    expect(backgroundBarOf([], t)).toBeNull()
  })

  it('有在跑的:只画图标,几条在跑和最近那条命令写在提示里', () => {
    const bar = backgroundBarOf([row(1), row(2, { running: false, exitCode: 0 }), row(3)], t)
    expect(bar?.iconOnly).toBe(true)
    expect(bar?.indicator).toMatchObject({ kind: 'icon', live: true })
    expect(bar?.text).toBe(t('background.barRunning', { count: 2 }))
    expect(bar?.tip?.startsWith(`${bar.text} · npm run dev`)).toBe(true)
  })

  it('全都退出了:图标不亮、数全部', () => {
    const bar = backgroundBarOf([row(1, { running: false, exitCode: 1 }), row(2, { running: false, exitCode: 0 })], t)
    expect(bar?.indicator).toMatchObject({ kind: 'icon', live: false })
    expect(bar?.text).toBe(t('background.barExited', { count: 2 }))
  })
})

describe('backgroundStateText', () => {
  it('在跑写已运行多久;被信号停的写信号(退出码也在时以信号为准),退出了写退出码,都没有写已退出', () => {
    expect(backgroundStateText(row(1, { startedAt: 0 }), 125_000, t)).toBe(t('background.running', { duration: '2m' }))
    expect(backgroundStateText(row(1, { running: false, exitCode: 3 }), 0, t)).toBe(t('background.exitCode', { code: 3 }))
    expect(backgroundStateText(row(1, { running: false, signal: 'SIGKILL' }), 0, t)).toBe(t('background.killed', { signal: 'SIGKILL' }))
    expect(backgroundStateText(row(1, { running: false, exitCode: 0, signal: 'SIGKILL' }), 0, t)).toBe(t('background.killed', { signal: 'SIGKILL' }))
    expect(backgroundStateText(row(1, { running: false }), 0, t)).toBe(t('background.exited'))
  })
})
