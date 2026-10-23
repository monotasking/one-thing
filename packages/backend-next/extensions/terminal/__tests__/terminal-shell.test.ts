import { describe, expect, it } from 'vitest'
import { loginShell } from '../terminal-shell.js'

describe('loginShell', () => {
  it('起用户的登录 shell:SHELL 带 -l;没设或是空串时 macOS /bin/zsh、别处 /bin/bash', () => {
    expect(loginShell({ SHELL: '/opt/fish' }, 'darwin')).toMatchObject({ file: '/opt/fish', args: ['-l'] })
    expect(loginShell({}, 'darwin').file).toBe('/bin/zsh')
    expect(loginShell({ SHELL: '' }, 'linux').file).toBe('/bin/bash')
  })

  it('环境是后端进程的环境:去掉拉起后端时加的 ELECTRON_RUN_AS_NODE 与 ONETHING_NEXT_*,TERM / COLORTERM 换成这只终端的,别的原样(不加 bash 工具的 PAGER / GIT_PAGER)', () => {
    const shell = loginShell({ SHELL: '/bin/zsh', PATH: '/usr/bin', HOME: '/home/u', LANG: 'zh_CN.UTF-8', TERM: 'dumb', ELECTRON_RUN_AS_NODE: '1', ONETHING_NEXT_STORE_PATH: '/s', ONETHING_NEXTISH: 'kept' }, 'darwin')
    expect(shell.env).toEqual({ SHELL: '/bin/zsh', PATH: '/usr/bin', HOME: '/home/u', LANG: 'zh_CN.UTF-8', TERM: 'xterm-256color', COLORTERM: 'truecolor', ONETHING_NEXTISH: 'kept' })
  })
})
