import { describe, expect, it } from 'vitest'
import { electronNodeHelperPath } from '../electron-node-helper.js'

const always = () => true
const never = () => false

describe('electronNodeHelperPath', () => {
  it('macOS 上把主程序换成同一个 bundle 里的 Helper', () => {
    expect(electronNodeHelperPath('/Applications/onething.app/Contents/MacOS/onething', 'darwin', always))
      .toBe('/Applications/onething.app/Contents/Frameworks/onething Helper.app/Contents/MacOS/onething Helper')
    expect(electronNodeHelperPath('/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', 'darwin', always))
      .toBe('/x/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper')
  })

  it('Helper 不在就原样返回(起不来比多一枚图标要紧)', () => {
    const exec = '/Applications/onething.app/Contents/MacOS/onething'
    expect(electronNodeHelperPath(exec, 'darwin', never)).toBe(exec)
  })

  it('别的平台、或者不是 .app 里的执行文件,原样返回', () => {
    expect(electronNodeHelperPath('C:\\onething\\onething.exe', 'win32', always)).toBe('C:\\onething\\onething.exe')
    expect(electronNodeHelperPath('/opt/onething/onething', 'linux', always)).toBe('/opt/onething/onething')
    expect(electronNodeHelperPath('/usr/local/bin/node', 'darwin', always)).toBe('/usr/local/bin/node')
  })
})
