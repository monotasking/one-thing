import { agentContract } from './agent.js'
import { backendContract } from './backend.js'
import { costContract } from './cost.js'
import type { Contract } from './contract-define.js'
import { modelsContract } from './models.js'
import { sessionContract } from './session.js'
import { settingsContract } from './settings.js'
import { threadsContract } from './threads.js'
import { translateContract } from './translate.js'

export const CORE_CONTRACTS: readonly Contract[] = [backendContract, sessionContract, settingsContract, modelsContract]

export const EXTENSION_CONTRACTS: readonly Contract[] = [costContract, translateContract, agentContract, threadsContract]

export const ALL_CONTRACTS: readonly Contract[] = [...CORE_CONTRACTS, ...EXTENSION_CONTRACTS]
