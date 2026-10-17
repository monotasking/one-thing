import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import { foldAll } from '@onething/contract/session-fold'
import type { ModelInfo, ProviderStreamRequest } from '@onething/backend-next/provider'
import { AnthropicMessagesProvider, OpenAIChatProvider } from '@onething/backend-next/provider'
import { modelHistoryOf } from '@onething/backend-next/session'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const LEDGER_FIXTURES = path.join(root, 'packages/contract/__fixtures__/ledger-v1')
export const VIEW_FIXTURES = path.join(root, 'packages/backend-next/session/__fixtures__/view-v1')
export const ENCODE_FIXTURES = path.join(root, 'packages/backend-next/provider/__fixtures__/encode-v1')

class GoldenOpenAI extends OpenAIChatProvider {
  readonly id = 'golden-openai'
  models(): readonly ModelInfo[] { return [] }
}
class GoldenAnthropic extends AnthropicMessagesProvider {
  readonly id = 'golden-anthropic'
  models(): readonly ModelInfo[] { return [{ id: 'm', contextWindow: 200_000, maxOutputTokens: 4_096, pricePerMillionTokens: { input: 1, output: 5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' } }] }
}

export function ledgerNames(): string[] {
  return readdirSync(LEDGER_FIXTURES).filter((n) => n.endsWith('.jsonl')).map((n) => n.replace(/\.jsonl$/, '')).sort()
}

export function readLedger(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(LEDGER_FIXTURES, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as SealedSessionRecord)
}

export function viewOf(name: string) {
  const records = readLedger(name)
  return modelHistoryOf(foldAll((records[0].data as { id: string }).id, records), ROOT_BRANCH_ID)
}

export function encodeRequest(name: string): { openai: Record<string, unknown>; anthropic: Record<string, unknown> } {
  const request: ProviderStreamRequest = {
    modelId: 'm', system: 'sys', messages: viewOf(name), params: {}, signal: new AbortController().signal,
    tools: [{ name: 'read', description: '读文件', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, origin: 'core' }],
  }
  return { openai: new GoldenOpenAI({ baseUrl: 'https://x', apiKey: 'k' }).encode(request), anthropic: new GoldenAnthropic({ baseUrl: 'https://x', apiKey: 'k' }).encode(request) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(VIEW_FIXTURES, { recursive: true })
  mkdirSync(ENCODE_FIXTURES, { recursive: true })
  for (const name of ledgerNames()) {
    writeFileSync(path.join(VIEW_FIXTURES, `${name}.view.json`), `${JSON.stringify(viewOf(name), null, 2)}\n`)
    const encoded = encodeRequest(name)
    writeFileSync(path.join(ENCODE_FIXTURES, `${name}.openai.json`), `${JSON.stringify(encoded.openai, null, 2)}\n`)
    writeFileSync(path.join(ENCODE_FIXTURES, `${name}.anthropic.json`), `${JSON.stringify(encoded.anthropic, null, 2)}\n`)
    console.log(`[view-goldens] ${name}`)
  }
}
