import { describe, expect, it } from 'vitest'
import { layoutGraph } from '../git-graph'
import type { GraphCommit, GraphOptions } from '../git-graph'

const commit = (oid: string, ...parents: string[]): GraphCommit => ({ oid, parents })
const whole: GraphOptions = { main: null, worktreeOn: null, unfinished: false }

describe('layoutGraph', () => {
  it('一条直线全在第一条泳道,尾巴上没有往下的线', () => {
    const rows = layoutGraph([commit('c', 'b'), commit('b', 'a'), commit('a')], { ...whole, main: 'c' })
    expect(rows.map((row) => row.lane)).toEqual([0, 0, 0])
    expect(rows.map((row) => row.color)).toEqual([0, 0, 0])
    expect(rows[0].above).toEqual([])
    expect(rows[2].below).toEqual([])
  })

  it('没并进主线的分支排在主线前面时,主线那条泳道留着、到了才画', () => {
    const rows = layoutGraph([commit('x', 'a'), commit('m', 'a'), commit('a')], { ...whole, main: 'm' })
    expect(rows[0]).toMatchObject({ lane: 1, through: [] })
    expect(rows[1]).toMatchObject({ lane: 0, color: 0, above: [] })
    expect(rows[2].lane).toBe(0)
    expect(rows[2].above.map((stroke) => [stroke.from, stroke.to])).toEqual([[0, 0], [1, 0]])
  })

  it('合并提交往第二个父提交开一条新泳道,并在分叉处收回来', () => {
    const rows = layoutGraph([commit('m', 'a', 'x'), commit('x', 'base'), commit('a', 'base'), commit('base')], { ...whole, main: 'm' })
    expect(rows[0].below.map((stroke) => [stroke.from, stroke.to])).toEqual([[0, 0], [0, 1]])
    expect(rows[1].lane).toBe(1)
    expect(rows[3].above.map((stroke) => stroke.from).sort()).toEqual([0, 1])
  })

  it('没提交的改动画成一条虚线,接到当前提交上', () => {
    const rows = layoutGraph([commit('b', 'a'), commit('a')], { main: 'b', worktreeOn: 'b', unfinished: false })
    expect(rows).toHaveLength(3)
    expect(rows[0].below[0].dashed).toBe(true)
    expect(rows[1].lane).toBe(0)
    expect(rows[1].above).toEqual([expect.objectContaining({ from: rows[0].lane, to: 0, dashed: true })])
  })

  it('还有下一页时,父提交不在这一页的线继续往下走;到底了就断', () => {
    const page = [commit('b', 'a')]
    expect(layoutGraph(page, { ...whole, unfinished: true })[0].below).toHaveLength(1)
    expect(layoutGraph(page, whole)[0].below).toEqual([])
  })

  it('每一行收到的线,正好是上一行送下来的线', () => {
    const commits = Array.from({ length: 400 }, (_, index) => {
      const parents = [index + 1, index % 7 === 0 ? index + 5 : null, index % 11 === 0 ? index + 9 : null]
      return commit(String(index), ...parents.filter((parent): parent is number => parent !== null && parent < 400).map(String))
    })
    const rows = layoutGraph(commits, { ...whole, main: '3' })
    rows.slice(1).forEach((row, index) => {
      const sent = new Set([...rows[index].through, ...rows[index].below].map((stroke) => stroke.to))
      const received = new Set([...row.above, ...row.through].map((stroke) => stroke.from))
      expect([...received].sort()).toEqual([...sent].sort())
    })
  })
})
