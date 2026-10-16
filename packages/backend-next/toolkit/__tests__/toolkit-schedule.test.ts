import { describe, expect, it } from 'vitest'
import { planExecution, type ToolFootprint } from '../toolkit-schedule.js'

const read = (file: string): ToolFootprint => ({ readOnly: true, touches: [file] })
const write = (file: string): ToolFootprint => ({ readOnly: false, touches: [file] })
const bash: ToolFootprint = { readOnly: false, touches: ['*'] }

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
})
