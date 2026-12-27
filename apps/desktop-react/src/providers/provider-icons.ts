import claude from '../assets/providers/claude.svg'
import deepseek from '../assets/providers/deepseek.svg'
import gemini from '../assets/providers/gemini.svg'
import githubCopilot from '../assets/providers/github-copilot.svg'
import grok from '../assets/providers/grok.svg'
import kimi from '../assets/providers/kimi.svg'
import openai from '../assets/providers/openai.svg'
import openrouter from '../assets/providers/openrouter.svg'
import zhipu from '../assets/providers/zhipu.svg'
import volcengine from '../assets/providers/volcengine.svg'
import minimax from '../assets/providers/minimax.svg'
import siliconflow from '../assets/providers/siliconflow.svg'
import stepfun from '../assets/providers/stepfun.svg'
import mimo from '../assets/providers/mimo.svg'
import mistral from '../assets/providers/mistral.svg'
import groq from '../assets/providers/groq.svg'
import together from '../assets/providers/together.svg'
import fireworks from '../assets/providers/fireworks.svg'
import cerebras from '../assets/providers/cerebras.svg'
import opencode from '../assets/providers/opencode.svg'
import ollama from '../assets/providers/ollama.svg'
import lmstudio from '../assets/providers/lmstudio.svg'
import vercel from '../assets/providers/vercel.svg'
import huggingface from '../assets/providers/huggingface.svg'
import nvidia from '../assets/providers/nvidia.svg'
import tencent from '../assets/providers/tencent.svg'

/**
 * 供应商家族 id → 图标资源 URL(09-14,用户报障「供应商只有字母」)。
 *
 * **这张表里没有一行判断** —— 加一家 = 放一只 svg + 在这里加一行。认不出的 id
 * (自定义家 `custom:xxx`、还没画图标的家)答 `undefined`,消费方回落首字母
 * (`projection.initialOf`)。「有没有图标」因此是一格**数据**,不是一段 if。
 *
 * 键 = 家族 id,也就是名册下发的 `ProviderInfo.family.id`
 * (grok / openai / claude / kimi 四家)或独立供应商自己的 provider id
 * (deepseek / zhipu / openrouter / gemini / github-copilot)。
 *
 * 素材:`src/assets/providers/`,两个产地 ——
 * · 官方彩色档(svgl 收录的厂商官方 SVG):`PROVIDER_COLOR_ICONS` 认得出的那批,
 *   原色渲染,黑白标志由 `.invert` 在暗色下反色;
 * · `@lobehub/icons-static-svg` 的单色档(MIT,见那个目录的 LICENSE.md):
 *   `fill="currentColor"`、`viewBox 0 0 24 24`,走 mask 跟 `currentColor`。
 */
export const PROVIDER_ICONS: Readonly<Record<string, string>> = {
  openai,
  claude,
  grok,
  kimi,
  deepseek,
  zhipu,
  openrouter,
  gemini,
  'github-copilot': githubCopilot,
  volcengine,
  minimax,
  siliconflow,
  stepfun,
  mimo,
  mistral,
  groq,
  together,
  fireworks,
  cerebras,
  opencode,
  ollama,
  lmstudio,
  vercel,
  huggingface,
  nvidia,
  tencent,
}

/** 这一家有图标吗。没有(自定义家 / 认不出的 id)答 undefined,消费方回落首字母。 */
/**
 * 订阅半边与独立家共用同一枚图标：`grok-oauth` 是 grok、`claude-code` 是 claude、
 * `kimi-code` 是 kimi、`codex` 是 openai。会话卡片只记 `providerId`，设置里记的是
 * 家族 id —— 这张别名表让两处读到同一枚官方图标。
 */
const FAMILY_ALIAS: Readonly<Record<string, string>> = {
  'grok-oauth': 'grok',
  'claude-code': 'claude',
  'kimi-code': 'kimi',
  codex: 'openai',
  'ollama-cloud': 'ollama',
}

export function providerIconOf(familyId: string): string | undefined {
  return PROVIDER_ICONS[FAMILY_ALIAS[familyId] ?? familyId]
}

/**
 * 品牌原色（`--fb-provider-*`）。没有登记的家（自定义 / 黑色系）答 undefined，
 * 由 `currentColor` 跟着主题走 —— 黑图标在暗色底上会消失，那不是「原色」。
 */
const PROVIDER_BRAND_COLORS: Readonly<Record<string, string>> = {
  openai: 'var(--fb-provider-openai)',
  claude: 'var(--fb-provider-claude)',
  deepseek: 'var(--fb-provider-deepseek)',
  gemini: 'var(--fb-provider-gemini)',
  openrouter: 'var(--fb-provider-openrouter)',
  zhipu: 'var(--fb-provider-zhipu)',
  volcengine: 'var(--fb-provider-volcengine)',
  minimax: 'var(--fb-provider-minimax)',
  siliconflow: 'var(--fb-provider-siliconflow)',
  stepfun: 'var(--fb-provider-stepfun)',
  mistral: 'var(--fb-provider-mistral)',
  groq: 'var(--fb-provider-groq)',
  together: 'var(--fb-provider-together)',
  fireworks: 'var(--fb-provider-fireworks)',
  cerebras: 'var(--fb-provider-cerebras)',
}

export function providerBrandColorOf(familyId: string): string | undefined {
  return PROVIDER_BRAND_COLORS[FAMILY_ALIAS[familyId] ?? familyId]
}

const PROVIDER_COLOR_ICONS: Readonly<Record<string, { readonly invertInDark: boolean }>> = {
  openai: { invertInDark: true },
  claude: { invertInDark: false },
  gemini: { invertInDark: false },
  deepseek: { invertInDark: false },
  openrouter: { invertInDark: true },
  grok: { invertInDark: true },
  mistral: { invertInDark: false },
  'github-copilot': { invertInDark: true },
  groq: { invertInDark: false },
  nvidia: { invertInDark: false },
  ollama: { invertInDark: true },
  vercel: { invertInDark: true },
  cerebras: { invertInDark: false },
  opencode: { invertInDark: true },
}

export function providerColorIconOf(
  familyId: string,
): { readonly url: string; readonly invertInDark: boolean } | undefined {
  const key = FAMILY_ALIAS[familyId] ?? familyId
  const meta = PROVIDER_COLOR_ICONS[key]
  const url = PROVIDER_ICONS[key]
  return meta && url ? { url, invertInDark: meta.invertInDark } : undefined
}
