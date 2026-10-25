import { agentContract } from './agent.js'
import { backendContract } from './backend.js'
import { backgroundContract } from './background.js'
import { costContract } from './cost.js'
import { credentialsContract } from './credentials.js'
import { extensionsContract } from './extensions.js'
import { gitContract } from './git.js'
import { historyCompactContract } from './history-compact.js'
import type { Contract } from './contract-define.js'
import { inboxContract } from './inbox.js'
import { jobContract } from './job.js'
import { mcpContract } from './mcp.js'
import { modelCompareContract } from './model-compare.js'
import { modelListContract } from './model-list.js'
import { modelsContract } from './models.js'
import { openaiCompatibleContract } from './openai-compatible.js'
import { providerOptionsContract } from './provider-options.js'
import { proxyContract } from './proxy.js'
import { sessionContract } from './session.js'
import { settingsContract } from './settings.js'
import { spacesContract } from './spaces.js'
import { terminalContract } from './terminal.js'
import { threadsContract } from './threads.js'
import { timerContract } from './timer.js'
import { translateContract } from './translate.js'
import { translateReviewContract } from './translate-review.js'
import { wechatContract } from './wechat.js'
import { workspaceContract } from './workspace.js'

export const CORE_CONTRACTS: readonly Contract[] = [backendContract, spacesContract, sessionContract, settingsContract, modelsContract, inboxContract, jobContract, credentialsContract, extensionsContract, backgroundContract]

export const EXTENSION_CONTRACTS: readonly Contract[] = [costContract, translateContract, agentContract, threadsContract, timerContract, translateReviewContract, modelCompareContract, mcpContract, openaiCompatibleContract, wechatContract, historyCompactContract, workspaceContract, gitContract, terminalContract, proxyContract, providerOptionsContract, modelListContract]

export const ALL_CONTRACTS: readonly Contract[] = [...CORE_CONTRACTS, ...EXTENSION_CONTRACTS]
