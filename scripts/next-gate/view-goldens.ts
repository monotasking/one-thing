import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import { foldAll } from '@onething/contract/session-fold'
import type { SystemSegment, ToolSpec } from '@onething/contract/stages'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost, defaultTextsRoot, loadTexts, nodeFileAccess } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import { DetachedCalls } from '@onething/backend-next/process'
import { SignalBus } from '@onething/backend-next/signal'
import type { ModelInfo, ProviderStreamRequest } from '@onething/backend-next/provider'
import { AnthropicMessagesProvider, GeminiProvider, OpenAIChatProvider, OpenAIResponsesProvider } from '@onething/backend-next/provider'
import { SESSION_TEXT_FILES, composeSystem, modelHistoryOf, resolveAttachments, type ComposedSystem, type ResolveIO } from '@onething/backend-next/session'
import { CORE_TOOLS, ShellCommands, THREAD_TOOLS, TOOLKIT_TEXT_FILES, ToolOutputs, Toolkit } from '@onething/backend-next/toolkit'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const LEDGER_FIXTURES = path.join(root, 'packages/contract/__fixtures__/ledger-v1')
export const VIEW_FIXTURES = path.join(root, 'packages/backend-next/session/__fixtures__/view-v1')
export const ENCODE_FIXTURES = path.join(root, 'packages/backend-next/provider/__fixtures__/encode-v1')
const ATTACHMENT_FIXTURES = path.join(root, 'packages/backend-next/session/__fixtures__/attachments-v1')
const ATTACHMENT_FIXTURE_FILES: Readonly<Record<string, string>> = {
  '/fixtures/shot.png': 'shot.png',
  '/fixtures/notes.md': 'notes.md',
  '/fixtures/a.ts': 'a.ts.txt',
}

async function readFixtureFile(file: string): Promise<Buffer | null> {
  const local = ATTACHMENT_FIXTURE_FILES[file]
  return local === undefined ? null : readFileSync(path.join(ATTACHMENT_FIXTURES, local))
}

const coreTexts = await loadTexts({ dir: defaultTextsRoot(), names: [...TOOLKIT_TEXT_FILES, ...SESSION_TEXT_FILES], files: { ...nodeFileAccess, watch: () => () => undefined }, log: noopLogger, onChanged: () => undefined })

const FIXTURE_IO: ResolveIO = {
  readFile: readFixtureFile,
  readBlob: async (hash) => { throw new Error(`账本夹具里不该有外置的 blob:${hash}`) },
  inputs: { image: true, document: true },
  contextWindow: 200_000, maxImages: Number.POSITIVE_INFINITY,
  reference: null,
  texts: coreTexts,
}

export const COMPOSED_CASES: Readonly<Record<string, readonly SystemSegment[]>> = {
  'coding-tools': [
    { id: 'agent', text: '你是写代码的助手:先读再改,只改要改的那几行,改完跑测试。', order: -100 },
    { id: 'project', text: '<project-instructions>\n# 规矩\n测试用 vitest。\n</project-instructions>', order: 100 },
  ],
}

const PLAIN_TOOLS: readonly ToolSpec[] = [{ name: 'read', description: '读文件', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, origin: 'core' }]

class GoldenOpenAI extends OpenAIChatProvider {
  readonly id = 'golden-openai'
  catalog(): readonly ModelInfo[] { return [] }
}
class GoldenResponses extends OpenAIResponsesProvider {
  readonly id = 'golden-responses'
  catalog(): readonly ModelInfo[] { return [{ id: 'm', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } }] }
}
class GoldenAnthropic extends AnthropicMessagesProvider {
  readonly id = 'golden-anthropic'
  catalog(): readonly ModelInfo[] { return [{ id: 'm', contextWindow: 200_000, maxOutputTokens: 4_096, pricePerMillionTokens: { input: 1, output: 5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } }] }
}
class GoldenGemini extends GeminiProvider {
  readonly id = 'golden-gemini'
  catalog(): readonly ModelInfo[] { return [{ id: 'm', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 2, output: 12 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } }] }
}

export function ledgerNames(): string[] {
  return readdirSync(LEDGER_FIXTURES).filter((n) => n.endsWith('.jsonl')).map((n) => n.replace(/\.jsonl$/, '')).sort()
}

export function composedNames(): string[] {
  return Object.keys(COMPOSED_CASES).sort()
}

export function readLedger(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(LEDGER_FIXTURES, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as SealedSessionRecord)
}

export function viewOf(name: string) {
  const records = readLedger(name)
  return modelHistoryOf(foldAll((records[0].data as { id: string }).id, records), ROOT_BRANCH_ID, coreTexts)
}


function coreToolkit(): Toolkit {
  return new Toolkit({
    coreTools: CORE_TOOLS, threadTools: THREAD_TOOLS, texts: coreTexts, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
    permissions: new PermissionDesk({ clock: systemClock, log: noopLogger, machine: { home: '/golden-home', platform: 'darwin', storePath: '/golden-store' }, settings: { get: () => ({ defaultYolo: false, commandRules: {} }), patch: () => Promise.reject(new Error('这里不记命令规则')) } }), log: noopLogger, clock: systemClock,
    signals: new SignalBus(), outputs: new ToolOutputs({ sessionsDir: '/golden-store/sessions', clock: systemClock, log: noopLogger }), processGroups: { track: () => () => undefined }, calls: new DetachedCalls({ clock: systemClock, log: noopLogger }), commands: new ShellCommands({ dir: '/golden-store/run/bin', log: noopLogger }),
  })
}

function defaultSurface(toolkit: Toolkit): readonly string[] {
  return toolkit.defaultIds()
}

export function systemOf(name: string): ComposedSystem {
  const toolkit = coreToolkit()
  return composeSystem({ mode: 'compose' }, COMPOSED_CASES[name], toolkit.usage(defaultSurface(toolkit)))
}

export async function encodeRequest(name: string): Promise<{ openai: Record<string, unknown>; anthropic: Record<string, unknown>; responses: Record<string, unknown>; gemini: ReturnType<GoldenGemini['encode']> }> {
  const composed = name in COMPOSED_CASES
  const toolkit = coreToolkit()
  const request: ProviderStreamRequest = {
    modelId: 'm', system: composed ? systemOf(name).system : 'sys', messages: await resolveAttachments(viewOf(name), FIXTURE_IO), params: {}, signal: new AbortController().signal,
    tools: composed ? toolkit.surface(defaultSurface(toolkit)) : PLAIN_TOOLS,
  }
  return {
    openai: new GoldenOpenAI({ baseUrl: 'https://x', apiKey: 'k' }).encode(request),
    anthropic: new GoldenAnthropic({ baseUrl: 'https://x', apiKey: 'k' }).encode(request),
    responses: new GoldenResponses({ baseUrl: 'https://x', apiKey: 'k' }).encode(request),
    gemini: new GoldenGemini({ baseUrl: 'https://x', apiKey: 'k' }).encode(request),
  }
}

export async function goldenFiles(): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
  for (const name of ledgerNames()) {
    files.set(path.join(VIEW_FIXTURES, `${name}.view.json`), json(viewOf(name)))
    const encoded = await encodeRequest(name)
    files.set(path.join(ENCODE_FIXTURES, `${name}.openai.json`), json(encoded.openai))
    files.set(path.join(ENCODE_FIXTURES, `${name}.anthropic.json`), json(encoded.anthropic))
    files.set(path.join(ENCODE_FIXTURES, `${name}.responses.json`), json(encoded.responses))
    files.set(path.join(ENCODE_FIXTURES, `${name}.gemini.json`), json(encoded.gemini))
  }
  for (const name of composedNames()) files.set(path.join(VIEW_FIXTURES, `${name}.system.json`), json(systemOf(name)))
  return files
}

function check(files: Map<string, string>): number {
  const stale: string[] = []
  for (const [file, text] of files) {
    if (!existsSync(file)) stale.push(`缺:${path.relative(root, file)}`)
    else if (readFileSync(file, 'utf8') !== text) stale.push(`过期:${path.relative(root, file)}`)
  }
  for (const dir of [VIEW_FIXTURES, ENCODE_FIXTURES]) {
    for (const name of readdirSync(dir)) {
      if (!files.has(path.join(dir, name))) stale.push(`多余:${path.relative(root, path.join(dir, name))}`)
    }
  }
  for (const line of stale) console.error(`[view-goldens] ${line}`)
  if (stale.length > 0) {
    console.error('[view-goldens] 规矩:金样由代码生成,改了视图、编码或系统提示就跑 bun run next:view-goldens 重生成,审过 diff 再提交。')
    return 1
  }
  console.log(`[view-goldens] ok,${files.size} 份金样与代码一致`)
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await goldenFiles()
  if (process.argv.includes('--check')) process.exit(check(files))
  mkdirSync(VIEW_FIXTURES, { recursive: true })
  mkdirSync(ENCODE_FIXTURES, { recursive: true })
  for (const [file, text] of files) writeFileSync(file, text)
  console.log(`[view-goldens] 写了 ${files.size} 份金样`)
}
