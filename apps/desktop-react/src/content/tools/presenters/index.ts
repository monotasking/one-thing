import { registerToolPresenter } from '../presenter'
import { bashPresenter } from './bash'
import { editPresenter } from './edit'
import { kindPresenter } from './kind'
import { readPresenter } from './read'
import { threadsPresenter } from './threads'
import { webPresenter } from './web'

registerToolPresenter(kindPresenter)
registerToolPresenter(readPresenter)
registerToolPresenter(editPresenter)
registerToolPresenter(bashPresenter)
registerToolPresenter(webPresenter)
registerToolPresenter(threadsPresenter)
