import type { MiniActivity as ComputerActivity } from '../../data/next/computer-mini-next'

/** 一步电脑操控的样子(测试用);缺省是「点「7」之前」。 */
export const step = (extra: Partial<ComputerActivity> = {}): ComputerActivity => ({
  seq: 1, sessionId: 's', app: 'Calc', phase: 'before', action: 'click', text: '点「7」', frame: 1, size: { width: 400, height: 300 },
  point: { x: 40, y: 30 }, box: null, to: null, button: 'left', count: 1, typed: null, keys: null, direction: null, effect: null, at: 0, geometry: null, covers: [], ...extra,
})
