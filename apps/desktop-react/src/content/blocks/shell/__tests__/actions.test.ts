import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  blockActionIconName,
  blockActionLabelKey,
  isBlockActionRunnable,
  runBlockAction,
  type ZoomContent,
} from '../actions'
import { configureBlockRunPort } from '../run-port'
import { __resetLogForTests, dumpLog } from '../../../../services/log'

describe('zoom:两个取件口', () => {
  it('一个都没有 → 不露出(点了没反应比没这个钮更糟)', () => {
    expect(isBlockActionRunnable({ verb: 'zoom' })).toBe(false)
  })

  it('有 svg 取件口 → 露出', () => {
    expect(isBlockActionRunnable({ verb: 'zoom', svg: () => '<svg/>' })).toBe(true)
  })

  it('**有 image 取件口 → 也露出**(位图那一档)', () => {
    expect(isBlockActionRunnable({ verb: 'zoom', image: () => ({ src: 'x.png', alt: 'a' }) })).toBe(true)
  })

  it('取件口在、此刻交不出东西 → 仍然露出:那是诚实的中间态,不是坏钮', () => {
    expect(isBlockActionRunnable({ verb: 'zoom', image: () => undefined })).toBe(true)
  })
})

describe('zoom:执行器把内容交给浮层', () => {
  const runtime = (openZoom: (c: ZoomContent) => void) => ({
    toggleSource: () => undefined,
    openZoom,
    runScript: () => Promise.resolve(),
  })

  it('位图那一支:浮层收到 `{ image }`', async () => {
    const openZoom = vi.fn()
    await runBlockAction(
      { verb: 'zoom', image: () => ({ src: 'file:///a.png', alt: '猫' }) },
      runtime(openZoom),
    )
    expect(openZoom).toHaveBeenCalledWith({ image: { src: 'file:///a.png', alt: '猫' } })
  })

  it('矢量那一支:浮层收到 `{ svg }`', async () => {
    const openZoom = vi.fn()
    await runBlockAction({ verb: 'zoom', svg: () => '<svg/>' }, runtime(openZoom))
    expect(openZoom).toHaveBeenCalledWith({ svg: '<svg/>' })
  })

  it('取不到东西 → 什么都不做,**不开一个空浮层**', async () => {
    const openZoom = vi.fn()
    await runBlockAction({ verb: 'zoom', image: () => undefined }, runtime(openZoom))
    expect(openZoom).not.toHaveBeenCalled()
  })
})

describe('run:装了执行器才露出', () => {
  const action = { verb: 'run', shell: 'bash', script: 'ls -l' } as const

  afterEach(() => configureBlockRunPort(undefined))

  it('没装端口 → 不露出(点了没反应比没这个钮更糟)', () => {
    expect(isBlockActionRunnable(action)).toBe(false)
  })

  it('装了端口 → 露出', () => {
    configureBlockRunPort({ run: () => Promise.resolve() })
    expect(isBlockActionRunnable(action)).toBe(true)
  })

  it('标签是「运行」那一格', () => {
    expect(blockActionLabelKey(action, false)).toBe('block.action.run')
  })
})

describe('run:执行器把 `{shell, script}` 交给壳', () => {
  const runtime = (runScript: (r: unknown) => Promise<void>) => ({
    toggleSource: () => undefined,
    openZoom: () => undefined,
    runScript: runScript as never,
  })

  beforeEach(() => __resetLogForTests())

  it('交出去的就是声明里那两格 —— 现场那两格由壳自己补', async () => {
    const runScript = vi.fn(() => Promise.resolve())
    await runBlockAction({ verb: 'run', shell: 'bash', script: 'echo hi' }, runtime(runScript))
    expect(runScript).toHaveBeenCalledWith({ shell: 'bash', script: 'echo hi' })
  })

  it('可见结果在终端里,所以返回 undefined(不走复制那种就地反馈)', async () => {
    const answer = await runBlockAction(
      { verb: 'run', shell: 'bash', script: 'echo hi' },
      runtime(() => Promise.resolve()),
    )
    expect(answer).toBeUndefined()
  })

  it('拒绝 → **不抛**,就地记一条 warn(不弹通知)', async () => {
    const boom = () => Promise.reject(new Error('开不出终端'))
    await expect(
      runBlockAction({ verb: 'run', shell: 'bash', script: 'ls' }, runtime(boom)),
    ).resolves.toBeUndefined()
    const warns = dumpLog().filter((row) => row.level === 'warn' && row.ns === 'content.blocks.run')
    expect(warns).toHaveLength(1)
    expect(warns[0].args.join(' ')).toContain('开不出终端')
  })
})

describe('icon:每颗钮都有自己的一副面孔', () => {
  it('五个动词各给一个形', () => {
    expect(blockActionIconName({ verb: 'copy', what: 'source', text: 'x' }, false)).toBe('Copy')
    expect(blockActionIconName({ verb: 'download', what: 'png', filename: 'a.png' }, false)).toBe(
      'Download',
    )
    expect(blockActionIconName({ verb: 'zoom' }, false)).toBe('Maximize2')
    expect(blockActionIconName({ verb: 'run', shell: 'bash', script: 'ls' }, false)).toBe('Play')
  })

  it('查看源码:关着是眼睛,开着是划掉的眼睛(与 label 的 hideSource 同步)', () => {
    expect(blockActionIconName({ verb: 'view-source' }, false)).toBe('Eye')
    expect(blockActionIconName({ verb: 'view-source' }, true)).toBe('EyeOff')
  })
})
