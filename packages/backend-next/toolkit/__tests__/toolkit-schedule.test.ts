import { describe, expect, it } from 'vitest'
import { planExecution } from '../toolkit-schedule.js'
import { READS_ANYTHING, TOUCHES_NOTHING, WRITES_ANYTHING, type ToolTouches } from '../toolkit-touches.js'

const read = (file: string): ToolTouches => ({ read: [file], write: [] })
const write = (file: string): ToolTouches => ({ read: [], write: [file] })
const bash = WRITES_ANYTHING

describe('planExecution', () => {
  it('两个文件各成一条链:读 A、读 B、改 A、写 B、读 A、读 B', () => {
    expect(planExecution([read('A'), read('B'), write('A'), write('B'), read('A'), read('B')])).toEqual([[], [], [0], [1], [2], [3]])
  })

  it('读之间永不冲突;bash 碰一切,前面全等它、它等前面全部', () => {
    expect(planExecution([read('A'), read('A'), read('B')])).toEqual([[], [], []])
    expect(planExecution([read('A'), write('B'), bash, read('A'), write('C')])).toEqual([[], [], [0, 1], [2], [2]])
  })

  it('同一文件的写排队,读等它前面所有碰这个文件的写', () => {
    expect(planExecution([write('X'), write('Y'), write('X'), read('X')])).toEqual([[], [], [0], [0, 2]])
  })

  it('什么都读的只和写冲突;什么都不碰的谁也不等', () => {
    expect(planExecution([READS_ANYTHING, READS_ANYTHING, read('A'), write('A'), READS_ANYTHING, bash, TOUCHES_NOTHING])).toEqual([[], [], [], [0, 1, 2], [3], [0, 1, 2, 3, 4], []])
  })

  it('一个调用读一个、写另一个:两边都算', () => {
    const copy: ToolTouches = { read: ['A'], write: ['handle:T1'] }
    expect(planExecution([write('A'), copy, read('A'), { read: [], write: ['handle:T1'] }])).toEqual([[], [0], [0], [1]])
  })
})
