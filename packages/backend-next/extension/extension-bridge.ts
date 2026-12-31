import { EXTENSION_PROTOCOL_VERSION, FROM_EXTENSION, REMOTE_STAGES, TO_EXTENSION, type ProtocolRequest, type Registration } from '@onething/contract/extension-protocol'
import type { ModelEvent, ModelRequestOnWire } from '@onething/contract/extension-models'
import type { ExtensionManifest, ExtensionStorageKind } from '@onething/contract/extension-manifest'
import type { AnswerStage, Stage, StageAnswer, StageData, TransformStage } from '@onething/contract/stages'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { Clock } from '@onething/backend-next/clock'
import { ToolDeniedError, outsideToolCall, type ShellCommandContext } from '@onething/backend-next/toolkit'
import { PeerGoneError, memoryPipes, ProtocolPeer, serveExtension, type ProtocolExtension } from '@onething/extension-sdk/host'
import type { ExtensionApi } from './extension-api.js'
import type { ExtensionDefinition, StageContext } from './extension-host.js'
import { providerFrom, type AskForAnswer } from './extension-offered-provider.js'

export const EXTENSION_DRAIN_MS = 3_000
const EXTENSION_ANSWER_GRACE_MS = 1_000

export interface ExtensionLine {
  readonly peer: ProtocolPeer
  start(): Promise<void>
  close(): Promise<void>
  stuck(): void
  farewell(): Promise<string>
  noted?(text: string): void
}

export function memoryLine(definition: ProtocolExtension): ExtensionLine {
  const [near, far] = memoryPipes()
  const extension = new ProtocolPeer(far)
  const peer = new ProtocolPeer(near)
  const parting: { leave: (reason: string) => void } = { leave: () => undefined }
  const left = new Promise<string>((resolve) => { parting.leave = resolve })
  serveExtension(extension, () => Promise.resolve(definition), { manifestInFull: true })
  return {
    peer,
    start: async () => {
      extension.listen()
      peer.listen()
      await peer.request(TO_EXTENSION.initialize, { protocol: EXTENSION_PROTOCOL_VERSION, id: definition.manifest.id })
    },
    close: async () => {
      peer.end('扩展停了')
      extension.end('扩展停了')
      parting.leave('停掉了')
    },
    stuck: () => undefined,
    farewell: () => left,
  }
}

export function overProtocol(manifest: ExtensionManifest, clock: Clock, open: () => ExtensionLine): ExtensionDefinition {
  return {
    manifest,
    async activate(api) {
      const bridge = new ExtensionBridge(manifest, api, clock, open())
      api.onDispose(() => bridge.close())
      await bridge.start()
    },
  }
}

export class ExtensionBridge {
  private readonly registered = new Map<number, Promise<() => void>>()
  private readonly running = new Set<Promise<unknown>>()
  private readonly commandCalls = new Map<number, ShellCommandContext>()
  private readonly answering = new Map<number, (event: ModelEvent) => void>()
  private readonly watches: (() => void)[] = []
  private answerer: number | null = null
  private nextCall = 1

  constructor(private readonly manifest: ExtensionManifest, private readonly api: ExtensionApi, private readonly clock: Clock, private readonly line: ExtensionLine) {}

  async start(): Promise<void> {
    this.answerExtension()
    await this.line.start()
    const settings = this.globalSettings()
    await this.line.peer.request(TO_EXTENSION.activate, { settings: settings?.get() ?? null, texts: this.api.texts.raw() })
    if (settings !== null) this.watches.push(settings.onChange((value, keys) => { this.line.peer.notify(TO_EXTENSION.settingsChanged, { settings: value, keys: [...keys] }) }))
    this.watches.push(this.api.texts.onChange(() => { this.line.peer.notify(TO_EXTENSION.textsChanged, { texts: this.api.texts.raw() }) }))
  }

  busy(): boolean {
    return this.running.size > 0
  }

  async close(): Promise<void> {
    const partings = async (): Promise<void> => {
      await Promise.allSettled([...this.running])
      await this.line.peer.request(TO_EXTENSION.dispose, {}).catch(() => undefined)
    }
    await this.within(partings())
    for (const registered of await Promise.allSettled(this.registered.values())) if (registered.status === 'fulfilled') registered.value()
    this.registered.clear()
    for (const unwatch of this.watches.splice(0)) unwatch()
    await this.line.close()
  }

  private globalSettings() {
    return this.manifest.settings === undefined || this.manifest.settings.scope === 'space' ? null : this.api.settings
  }

  private async within(work: Promise<unknown>): Promise<void> {
    const timeout: { cancel: () => void } = { cancel: () => undefined }
    const late = new Promise<void>((resolve) => { timeout.cancel = this.clock.setTimeout(resolve, EXTENSION_DRAIN_MS) })
    await Promise.race([work, late])
    timeout.cancel()
  }

  private async ask<Params, Result>(message: ProtocolRequest<Params, Result>, params: Params, signal: AbortSignal): Promise<Result> {
    const answer = this.line.peer.request(message, params, signal)
    const watch: { cancel: () => void } = { cancel: () => undefined }
    const watchForAnswer = (): void => { watch.cancel = this.clock.setTimeout(() => { void this.checkAlive() }, EXTENSION_ANSWER_GRACE_MS) }
    if (signal.aborted) watchForAnswer()
    else signal.addEventListener('abort', watchForAnswer, { once: true })
    this.running.add(answer)
    try {
      return await answer
    } catch (err) {
      if (!(err instanceof PeerGoneError)) {
        this.line.noted?.(`error in ${message.method}: ${err instanceof Error ? err.stack ?? err.message : String(err)}`)
        throw err
      }
      throw new Error(`扩展 ${this.manifest.id} 停了:${await this.line.farewell()}`)
    } finally {
      this.running.delete(answer)
      signal.removeEventListener('abort', watchForAnswer)
      watch.cancel()
    }
  }

  private async checkAlive(): Promise<void> {
    const cancel = this.clock.setTimeout(() => { this.line.stuck() }, EXTENSION_ANSWER_GRACE_MS)
    await this.line.peer.request(TO_EXTENSION.ping, {}).catch(() => undefined)
    cancel()
  }

  private async register(registration: number, as: Registration): Promise<void> {
    if (this.registered.has(registration)) throw new Error(`登记号 ${registration} 用过了`)
    const registered = (async () => this.registerAs(registration, as))()
    this.registered.set(registration, registered)
    await registered
  }

  private registerAs(registration: number, as: Registration): (() => void) | Promise<() => void> {
    switch (as.kind) {
      case 'transform':
      case 'observe':
      case 'answer':
        return this.registerStage(registration, as)
      case 'command':
        return this.api.commands.register({
          name: as.name,
          run: async ({ name, args, stdin }, ctx) => {
            const call = this.nextCall++
            this.commandCalls.set(call, ctx)
            const { sessionId, spaceId, runId, callId, workdir } = ctx
            try {
              return await this.ask(TO_EXTENSION.command, { registration, call, name, args: [...args], stdin, context: { sessionId, spaceId, runId, callId, workdir } }, ctx.signal)
            } finally {
              this.commandCalls.delete(call)
            }
          },
        })
      case 'provider':
        return this.registerProvider(registration, as.provider)
      case 'modelAnswerer':
        this.answerer = registration
        return () => { this.answerer = null }
      case 'sessionRecords':
        return this.api.sessions.observe(({ sessionId, record }) => { this.line.peer.notify(TO_EXTENSION.sessionRecord, { registration, sessionId, record }) })
    }
  }

  async answerModel(request: ModelRequestOnWire, signal: AbortSignal, onEvent: (event: ModelEvent) => void): Promise<void> {
    if (this.answerer === null) throw new Error(`扩展 ${this.manifest.id} 撤掉了 api.provider.answer`)
    await this.askProvider(this.answerer, request, signal, onEvent)
  }

  private async askProvider(registration: number, request: ModelRequestOnWire, signal: AbortSignal, onEvent: (event: ModelEvent) => void): Promise<void> {
    const call = this.nextCall++
    this.answering.set(call, onEvent)
    try {
      await this.ask(TO_EXTENSION.providerStream, { registration, call, request }, signal)
    } finally {
      this.answering.delete(call)
    }
  }

  private registerProvider(registration: number, offered: Extract<Registration, { kind: 'provider' }>['provider']): Promise<() => void> {
    const ask: AskForAnswer = (request, signal, onEvent) => this.askProvider(registration, request, signal, onEvent)
    return this.api.providers.registerWithApiKey({
      providerId: offered.id,
      name: offered.name,
      ...(offered.needsKey ? {} : { ownBaseUrl: true as const }),
      create: (apiKey, { baseUrl }) => providerFrom(offered, apiKey, baseUrl, ask),
    })
  }

  private registerStage(registration: number, as: Extract<Registration, { stage: Stage }>): () => void {
    const { stage } = as
    const own = this.manifest.provides?.provider.id
    if (own !== undefined && as.options.when !== undefined && as.options.when.provider !== own) throw new Error(`when 只能写 ${own}:清单里写了 provides.provider 的扩展,只在选了它自己的模型时才在跑`)
    const options = own === undefined ? as.options : { ...as.options, when: { provider: own } }
    if (!REMOTE_STAGES.includes(stage)) throw new Error(`时机 ${stage} 还不能用,能用的是 ${REMOTE_STAGES.join('、')}`)
    const call = (data: StageData[Stage], { sessionId, spaceId, runId }: StageContext) => ({ registration, stage, data, context: { sessionId, spaceId, runId } })
    if (as.kind === 'answer') return this.api.stages.answer(stage as AnswerStage, options, async (data, ctx) => ((await this.ask(TO_EXTENSION.answer, call(data, ctx), ctx.signal)).answer as StageAnswer<AnswerStage> | null) ?? undefined)
    if (as.kind === 'observe') return this.api.stages.observe(stage, options, async (data, ctx) => { await this.ask(TO_EXTENSION.observe, call(data, ctx), ctx.signal) })
    return this.api.stages.transform(stage as TransformStage, options, async (data, ctx) => (await this.ask(TO_EXTENSION.transform, call(data, ctx), ctx.signal)).patch ?? undefined)
  }

  private answerExtension(): void {
    const { api, line: { peer } } = this
    const answer: typeof peer.answer = (message, handler) => { peer.answer(message, (params, signal) => outsideToolCall(() => handler(params, signal))) }
    const done = async (work: void | Promise<unknown>): Promise<object> => {
      await work
      return {}
    }
    answer(FROM_EXTENSION.register, ({ registration, as }) => done(this.register(registration, as)))
    peer.hear(FROM_EXTENSION.unregister, ({ registration }) => {
      void this.registered.get(registration)?.then((undo) => { undo() }, () => undefined)
      this.registered.delete(registration)
    })
    peer.hear(FROM_EXTENSION.log, ({ level, message, fields }) => {
      api.log[level](message, fields)
      this.line.noted?.(`${level} ${message}${fields === undefined ? '' : ` ${JSON.stringify(fields)}`}`)
    })

    peer.hear(FROM_EXTENSION.sessionInvalidate, ({ sessionId }) => { api.sessions.invalidate(sessionId) })
    answer(FROM_EXTENSION.sessionGet, ({ sessionId }) => api.sessions.get(sessionId))
    answer(FROM_EXTENSION.sessionTask, ({ sessionId }) => api.sessions.task(sessionId))
    answer(FROM_EXTENSION.sessionStatus, ({ sessionId }) => api.sessions.status(sessionId))
    answer(FROM_EXTENSION.sessionChildren, ({ sessionId }) => api.sessions.children(sessionId))
    answer(FROM_EXTENSION.sessionList, (filter) => api.sessions.list(filter))
    answer(FROM_EXTENSION.sessionSpaceOf, ({ sessionId }) => api.sessions.spaceOf(sessionId))
    answer(FROM_EXTENSION.sessionMessages, ({ sessionId, branchId }) => api.sessions.messagesOnBranch(sessionId, branchId))
    answer(FROM_EXTENSION.sessionCountTokens, ({ sessionId, messages, model }) => api.sessions.countTokens(sessionId, messages, model))
    answer(FROM_EXTENSION.sessionTextOf, ({ sessionId, content }) => api.sessions.textOf(sessionId, content))
    answer(FROM_EXTENSION.sessionCreate, (input) => api.sessions.create(input))
    answer(FROM_EXTENSION.sessionSend, ({ sessionId, text, clipAs }) => api.sessions.send(sessionId, text, clipAs === undefined ? {} : { clipAs }))
    answer(FROM_EXTENSION.sessionRename, ({ sessionId, title }) => done(api.sessions.rename(sessionId, title)))
    answer(FROM_EXTENSION.sessionStop, async ({ sessionId }) => ({ stopped: await api.sessions.stop(sessionId) }))
    answer(FROM_EXTENSION.sessionNotify, ({ sessionId, text, attachments }) => done(api.sessions.notify(sessionId, { text, ...(attachments === undefined ? {} : { attachments }) })))

    answer(FROM_EXTENSION.modelComplete, ({ stream, tools, ...input }, signal) => api.models.complete({
      ...input,
      ...(input.sessionId === undefined && input.spaceId === undefined ? { spaceId: DEFAULT_SPACE_ID } : {}),
      ...(tools === undefined ? {} : { tools: tools.map((tool) => ({ ...tool, origin: `ext:${this.manifest.id}` })) }),
      ...(stream === undefined ? {} : { onText: (type, text) => { peer.notify(TO_EXTENSION.modelText, { stream, type, text }) } }),
      signal,
    }))
    answer(FROM_EXTENSION.modelList, async ({ sessionId, spaceId }) => (await api.models.usable(sessionId === undefined ? { spaceId: spaceId ?? DEFAULT_SPACE_ID } : { sessionId })).map(({ providerId, providerName, info }) => ({
      providerId, providerName, modelId: info.id, contextWindow: info.contextWindow, maxOutputTokens: info.maxOutputTokens,
      thinking: info.thinking, images: info.inputs.image, documents: info.inputs.document, tools: info.tools ?? true,
    })))
    peer.hear(FROM_EXTENSION.providerEvent, ({ call, event }) => { this.answering.get(call)?.(event) })

    answer(FROM_EXTENSION.ledgerRead, ({ sessionId, after }) => api.ledger.read(sessionId, after === undefined ? {} : { after }))
    answer(FROM_EXTENSION.ledgerAppend, ({ sessionId, record }) => api.ledger.append(sessionId, record))

    answer(FROM_EXTENSION.secretGet, async ({ name }) => {
      if (!(this.manifest.secrets ?? []).some((secret) => secret.name === name)) throw new Error(`清单的 secrets 里没有 ${name}`)
      return { value: await api.secrets.get(name) }
    })

    answer(FROM_EXTENSION.settingsPatch, ({ patch }) => done(api.settings.patch(patch)))

    const storage = () => api.storage
    answer(FROM_EXTENSION.storageDir, ({ kind, name }) => storage().ensureDir(kind, name))
    answer(FROM_EXTENSION.storageReadJson, ({ kind, name }) => storage().readJson(kind, name))
    answer(FROM_EXTENSION.storageWriteJson, ({ kind, name, value }) => done(storage().writeJson(kind, name, value)))
    answer(FROM_EXTENSION.storageWriteText, ({ kind, name, text }) => storage().writeText(kind, name, text))
    answer(FROM_EXTENSION.storageRemove, ({ kind, name }) => done(storage().remove(kind, name)))
    answer(FROM_EXTENSION.storageList, ({ kind }: { kind: ExtensionStorageKind }) => storage().list(kind))

    answer(FROM_EXTENSION.processRun, async ({ command, args, ...options }) => {
      const { stdout, stderr, exitCode, signal, startError, timedOut } = await api.process.run(command, args, options)
      return { exitCode, signal, startError, timedOut, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') }
    })

    answer(FROM_EXTENSION.commandAsk, async ({ call, kind, title }) => {
      const ctx = this.commandCalls.get(call)
      if (ctx === undefined) throw new Error('这条命令已经跑完了,不能再问')
      try {
        await ctx.sys.ask({ kind, title })
        return { allowed: true, by: null }
      } catch (err) {
        if (err instanceof ToolDeniedError) return { allowed: false, by: err.by }
        throw err
      }
    })

    answer(FROM_EXTENSION.extensionHas, ({ id }) => ({ active: api.extensions.has(id) }))
    answer(FROM_EXTENSION.extensionCall, async ({ id, method, input }, signal) => {
      const called: unknown = Object.hasOwn(api.extensions.use(id), method) ? api.extensions.use(id)[method] : undefined
      if (typeof called !== 'function') throw new Error(`扩展 ${id} 没有 ${method} 可以叫`)
      const answered: unknown = await (called as (input: unknown, options: { signal: AbortSignal }) => unknown)(input, { signal })
      if (typeof answered !== 'function') return answered ?? null
      this.watches.push(answered as () => void)
      return null
    })
  }
}
