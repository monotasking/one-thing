import { registerToolPresenter } from '../presenter'
import { automationPresenter } from './automation'
import { bashPresenter } from './bash'
import { editPresenter } from './edit'
import { kindPresenter } from './kind'
import { ranElsewherePresenter } from './ran-elsewhere'
import { readPresenter } from './read'
import { threadsPresenter } from './threads'
import { webPresenter } from './web'

registerToolPresenter(ranElsewherePresenter)
registerToolPresenter(kindPresenter)
registerToolPresenter(readPresenter)
registerToolPresenter(threadsPresenter)
registerToolPresenter(automationPresenter)
registerToolPresenter(editPresenter)
registerToolPresenter(bashPresenter)
registerToolPresenter(webPresenter)
