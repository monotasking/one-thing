import type { LoadableExtension } from '@onething/backend-next/extension'
import { agentExtension } from './agent/agent-extension.js'
import { apiSpyExtension } from './api-spy/api-spy-extension.js'
import { autoTitleExtension } from './auto-title/auto-title-extension.js'
import { capabilityExtension } from './capability/capability-extension.js'
import { deepSearchExtension } from './deep-search/deep-search-extension.js'
import { chatgptExtension } from './chatgpt/chatgpt-extension.js'
import { claudeExtension } from './claude/claude-extension.js'
import { computerExtension } from './computer/computer-extension.js'
import { costExtension } from './cost/cost-extension.js'
import { deepseekExtension } from './deepseek/deepseek-extension.js'
import { fakeKeyedExtension } from './fake-keyed/fake-keyed-extension.js'
import { fakeOAuthExtension } from './fake-oauth/fake-oauth-extension.js'
import { externalExtension } from './external/external-extension.js'
import { fakeProviderExtension } from './fake-provider/fake-provider-extension.js'
import { geminiExtension } from './gemini/gemini-extension.js'
import { gitExtension } from './git/git-extension.js'
import { grokExtension } from './grok/grok-extension.js'
import { historyCompactExtension } from './history-compact/history-compact-extension.js'
import { iconsExtension } from './icons/icons-extension.js'
import { kimiExtension } from './kimi/kimi-extension.js'
import { mcpExtension } from './mcp/mcp-extension.js'
import { navigateExtension } from './navigate/navigate-extension.js'
import { browserExtension } from './browser/browser-extension.js'
import { openaiCompatibleExtension } from './openai-compatible/openai-compatible-extension.js'
import { modelCompareExtension } from './model-compare/model-compare-extension.js'
import { modelListExtension } from './model-list/model-list-extension.js'
import { openaiExtension } from './openai/openai-extension.js'
import { openrouterExtension } from './openrouter/openrouter-extension.js'
import { pinyinExtension } from './pinyin/pinyin-extension.js'
import { projectInstructionsExtension } from './project-instructions/project-instructions-extension.js'
import { providerOptionsExtension } from './provider-options/provider-options-extension.js'
import { proxyExtension } from './proxy/proxy-extension.js'
import { qwenExtension } from './qwen/qwen-extension.js'
import { skillsExtension } from './skills/skills-extension.js'
import { threadsExtension } from './threads/threads-extension.js'
import { terminalExtension } from './terminal/terminal-extension.js'
import { themeExtension } from './theme/theme-extension.js'
import { runResumeExtension } from './run-resume/run-resume-extension.js'
import { timerExtension } from './timer/timer-extension.js'
import { toolCallExtension } from './tool-call/tool-call-extension.js'
import { toolReviewExtension } from './tool-review/tool-review-extension.js'
import { translateExtension } from './translate/translate-extension.js'
import { translateReviewExtension } from './translate-review/translate-review-extension.js'
import { wechatExtension } from './wechat/wechat-extension.js'
import { workspaceExtension } from './workspace/workspace-extension.js'
import { zhipuExtension } from './zhipu/zhipu-extension.js'
import { volcengineExtension } from './volcengine/volcengine-extension.js'
import { minimaxExtension } from './minimax/minimax-extension.js'
import { siliconflowExtension } from './siliconflow/siliconflow-extension.js'
import { stepfunExtension } from './stepfun/stepfun-extension.js'
import { mimoExtension } from './mimo/mimo-extension.js'
import { mistralExtension } from './mistral/mistral-extension.js'
import { groqExtension } from './groq/groq-extension.js'
import { togetherExtension } from './together/together-extension.js'
import { fireworksExtension } from './fireworks/fireworks-extension.js'
import { cerebrasExtension } from './cerebras/cerebras-extension.js'
import { opencodeExtension } from './opencode/opencode-extension.js'
import { ollamaExtension } from './ollama/ollama-extension.js'
import { lmstudioExtension } from './lmstudio/lmstudio-extension.js'
import { vercelExtension } from './vercel/vercel-extension.js'
import { huggingfaceExtension } from './huggingface/huggingface-extension.js'
import { nvidiaExtension } from './nvidia/nvidia-extension.js'
import { tencentExtension } from './tencent/tencent-extension.js'

export const TEST_EXTENSIONS: readonly LoadableExtension[] = [
  fakeProviderExtension,
  fakeOAuthExtension,
  fakeKeyedExtension,
]

export const BUILTIN_EXTENSIONS: readonly LoadableExtension[] = [
  apiSpyExtension,
  proxyExtension,
  providerOptionsExtension,
  deepseekExtension,
  kimiExtension,
  qwenExtension,
  zhipuExtension,
  claudeExtension,
  geminiExtension,
  openaiExtension,
  chatgptExtension,
  openrouterExtension,
  grokExtension,
  volcengineExtension,
  minimaxExtension,
  siliconflowExtension,
  stepfunExtension,
  mimoExtension,
  mistralExtension,
  groqExtension,
  togetherExtension,
  fireworksExtension,
  cerebrasExtension,
  opencodeExtension,
  ollamaExtension,
  lmstudioExtension,
  vercelExtension,
  huggingfaceExtension,
  nvidiaExtension,
  tencentExtension,
  modelListExtension,
  workspaceExtension,
  terminalExtension,
  themeExtension,
  iconsExtension,
  pinyinExtension,
  gitExtension,
  projectInstructionsExtension,
  skillsExtension,
  externalExtension,
  costExtension,
  toolCallExtension,
  autoTitleExtension,
  capabilityExtension,
  deepSearchExtension,
  translateExtension,
  toolReviewExtension,
  historyCompactExtension,
  agentExtension,
  threadsExtension,
  timerExtension,
  runResumeExtension,
  translateReviewExtension,
  modelCompareExtension,
  mcpExtension,
  computerExtension,
  navigateExtension,
  browserExtension,
  openaiCompatibleExtension,
  wechatExtension,
]
