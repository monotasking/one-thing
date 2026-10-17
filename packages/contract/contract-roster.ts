import { backendContract } from './backend.js'
import type { Contract } from './contract-define.js'
import { modelsContract } from './models.js'
import { sessionContract } from './session.js'
import { settingsContract } from './settings.js'

export const CORE_CONTRACTS: readonly Contract[] = [backendContract, sessionContract, settingsContract, modelsContract]
