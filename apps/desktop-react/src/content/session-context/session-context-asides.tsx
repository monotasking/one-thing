import { sessionContextBackend } from '../../data/session-context'
import { registerSessionAside } from '../session-asides'
import { SessionContextDrawer } from './SessionContextDrawer'

const available = () => sessionContextBackend().context !== undefined
const always = () => true

const unregister = registerSessionAside({
  id: 'session-context',
  place: 'side',
  available,
  useShown: always,
  Component: SessionContextDrawer,
})

if (import.meta.hot) import.meta.hot.dispose(() => unregister())
