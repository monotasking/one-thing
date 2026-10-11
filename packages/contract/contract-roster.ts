import { backendContract } from './backend.js'
import type { Contract } from './contract-define.js'
import { sessionContract } from './session.js'

export const CORE_CONTRACTS: readonly Contract[] = [backendContract, sessionContract]
