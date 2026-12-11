import { disposeRegistrations, registerKeymap } from './registry'


registerKeymap({
  id: 'default',
  nameKey: 'viewer.keymapDefault',
  implemented: true,
})

registerKeymap({
  id: 'vim',
  nameKey: 'viewer.keymapVim',
  modes: ['normal', 'insert'],
  commandLine: true,
  implemented: false,
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ keymaps: ['default', 'vim'] }))
}
