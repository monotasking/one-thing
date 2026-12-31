import { AsyncLocalStorage } from 'node:async_hooks'
import { EventEmitter, on } from 'node:events'
import { z } from 'zod'
import { modelEventSchema, providedProviderSchema, type ModelEvent, type ModelRequestOnWire } from '@onething/contract/extension-models'
import { EXTENSION_PROTOCOL_VERSION, FROM_EXTENSION, MANIFEST_FIELDS_NOT_REMOTE_YET, REMOTE_STAGES, STAGE_ANSWER_SCHEMAS, TO_EXTENSION, type CommandAnswerOnWire, type ManifestOnWire, type Registration, type StageContextOnWire } from '@onething/contract/extension-protocol'
import { textsOver } from '@onething/contract/extension-texts'
import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import { STAGES, type AnswerStage, type Stage, type StageMode } from '@onething/contract/stages'
import type { Command, CompletionInput, ExtensionApi, ExtensionDefinition, ExtensionLog, ExtensionSettings, ExtensionStages, ModelProvider, SessionRecordSeen, StageContext } from './extension-sdk-api.js'
import type { ProtocolPeer } from './extension-sdk-peer.js'

type StageFn = (data: unknown, ctx: StageContext) => unknown
type SettingsListener = Parameters<ExtensionSettings['onChange']>[0]

export interface ServeOptions {
  readonly manifestInFull: boolean
}

export function serveExtension(peer: ProtocolPeer, load: () => Promise<ExtensionDefinition>, options: ServeOptions): void {
  const loaded: { guest: Guest | null } = { guest: null }
  const guest = (): Guest => {
    if (loaded.guest === null) throw new Error('还没有 initialize')
    return loaded.guest
  }
  peer.answer(TO_EXTENSION.initialize, async ({ protocol, id }) => {
    if (protocol !== EXTENSION_PROTOCOL_VERSION) throw new Error(`后端说的是第 ${protocol} 版协议,这边是第 ${EXTENSION_PROTOCOL_VERSION} 版`)
    const definition = await load()
    if (definition.manifest.id !== id) throw new Error(`清单里的 id 是 ${definition.manifest.id},应该是 ${id}`)
    if (!options.manifestInFull) requireRemoteManifest(definition.manifest)
    loaded.guest = new Guest(definition, peer)
    return { protocol: EXTENSION_PROTOCOL_VERSION, manifest: onWire(definition.manifest) }
  })
  peer.answer(TO_EXTENSION.activate, ({ settings, texts }) => guest().activate(settings, texts))
  peer.answer(TO_EXTENSION.ping, () => ({}))
  peer.answer(TO_EXTENSION.dispose, () => guest().dispose())
  peer.answer(TO_EXTENSION.transform, async ({ registration, data, context }, signal) => ({ patch: (await guest().runStage(registration, data, context, signal) as object | undefined) ?? null }))
  peer.answer(TO_EXTENSION.observe, async ({ registration, data, context }, signal) => {
    await guest().runStage(registration, data, context, signal)
    return {}
  })
  peer.answer(TO_EXTENSION.answer, async ({ registration, stage, data, context }, signal) => ({ answer: checkedAnswer(stage as AnswerStage, await guest().runStage(registration, data, context, signal)) }))
  peer.answer(TO_EXTENSION.command, (call, signal) => guest().runCommand(call, signal))
  peer.answer(TO_EXTENSION.providerStream, (asked, signal) => guest().answerModel(asked, signal))
  peer.hear(TO_EXTENSION.modelText, ({ stream, ...said }) => { guest().hearModel(stream, said) })
  peer.hear(TO_EXTENSION.sessionRecord, ({ registration, ...seen }) => { guest().showRecord(registration, seen) })
  peer.hear(TO_EXTENSION.settingsChanged, ({ settings, keys }) => { guest().takeSettings(settings, keys) })
  peer.hear(TO_EXTENSION.textsChanged, ({ texts }) => { guest().takeTexts(texts) })
}

function checkedAnswer(stage: AnswerStage, answer: unknown): object | null {
  if (answer === undefined || answer === null) return null
  const parsed = STAGE_ANSWER_SCHEMAS[stage].safeParse(answer)
  if (!parsed.success) throw new TypeError(`${stage} 交出来的 ${JSON.stringify(answer)} 不对:${problemsOf(parsed.error)}`)
  return parsed.data
}

function problemsOf({ issues }: z.ZodError): string {
  return issues.map(({ path, message }) => [...path.map(String), message].join(' ')).join(';')
}

class Guest {
  private readonly stageFns = new Map<number, StageFn>()
  private readonly contributing = new AsyncLocalStorage<true>()
  private readonly commands = new Map<number, Command>()
  private readonly providers = new Map<number, NonNullable<ModelProvider['stream']>>()
  private readonly modelStreams = new Map<number, (event: ModelEvent) => void>()
  private readonly recordListeners = new Map<number, (seen: SessionRecordSeen) => void | Promise<void>>()
  private readonly settingsListeners = new Set<SettingsListener>()
  private readonly disposers: (() => void | Promise<void>)[] = []
  private readonly log: ExtensionLog
  private registering: Promise<unknown>[] = []
  private nextRegistration = 1
  private nextModelStream = 1
  private settings: Record<string, unknown> | null = null
  private texts: Readonly<Record<string, string>> = {}

  constructor(private readonly definition: ExtensionDefinition, private readonly peer: ProtocolPeer) {
    this.log = remoteLog(peer)
  }

  async activate(settings: Record<string, unknown> | null, texts: Readonly<Record<string, string>>): Promise<object> {
    this.settings = settings
    this.texts = texts
    await this.definition.activate(this.api())
    if (this.definition.manifest.provides !== undefined && this.providers.size === 0) throw new Error('清单里写了 provides.provider,activate 里要用 api.provider.answer(…) 给出怎么回答')
    while (this.registering.length > 0) await Promise.all(this.registering.splice(0))
    return {}
  }

  async dispose(): Promise<object> {
    for (const dispose of this.disposers.splice(0).reverse()) {
      try {
        await dispose()
      } catch (err) {
        this.log.warn('dispose failed', { err })
      }
    }
    return {}
  }

  async runStage(registration: number, data: unknown, context: StageContextOnWire, signal: AbortSignal): Promise<unknown> {
    return this.stageFns.get(registration)?.(data, { ...context, signal })
  }

  async runCommand({ registration, call, context, ...request }: { readonly registration: number; readonly call: number; readonly name: string; readonly args: readonly string[]; readonly stdin: string; readonly context: Parameters<Command['run']>[1] extends infer C ? Omit<C, 'signal' | 'ask'> : never }, signal: AbortSignal): Promise<CommandAnswerOnWire> {
    const command = this.commands.get(registration)
    if (command === undefined) return { stdout: '', stderr: `${request.name}: not available`, exitCode: 127 }
    return command.run(request, { ...context as Parameters<Command['run']>[1], signal, ask: async (question) => (await this.peer.request(FROM_EXTENSION.commandAsk, { call, ...question }, signal)).allowed })
  }

  async answerModel({ registration, call, request }: { readonly registration: number; readonly call: number; readonly request: ModelRequestOnWire }, signal: AbortSignal): Promise<object> {
    const stream = this.providers.get(registration)
    if (stream === undefined) throw new Error('这家服务商已经撤掉了')
    const pieces = stream({ ...request, signal })[Symbol.asyncIterator]()
    const left = new Promise<null>((resolve) => { signal.addEventListener('abort', () => { resolve(null) }, { once: true }) })
    for (;;) {
      const piece = signal.aborted ? null : await Promise.race([pieces.next(), left])
      if (piece === null) {
        void Promise.resolve(pieces.return?.()).catch(() => undefined)
        break
      }
      if (piece.done === true) break
      const parsed = modelEventSchema.safeParse(piece.value)
      if (!parsed.success) throw new TypeError(`stream 交出来的 ${JSON.stringify(piece.value)} 不对:${problemsOf(parsed.error)}`)
      this.peer.notify(FROM_EXTENSION.providerEvent, { call, event: parsed.data })
    }
    return {}
  }

  hearModel(stream: number, event: ModelEvent): void {
    this.modelStreams.get(stream)?.(event)
  }

  private async *streamModel({ signal, ...input }: CompletionInput): AsyncGenerator<ModelEvent> {
    const stream = this.nextModelStream++
    const leaving = new AbortController()
    const events = new EventEmitter()
    const arriving = on(events, 'event', { close: ['end'] }) as AsyncIterable<[ModelEvent]>
    events.on('error', () => undefined)
    this.modelStreams.set(stream, (event) => { events.emit('event', event) })
    this.peer.request(FROM_EXTENSION.modelComplete, { ...input, stream }, signal === undefined ? leaving.signal : AbortSignal.any([signal, leaving.signal])).then(({ toolCalls, finish, usage }) => {
      for (const call of toolCalls) events.emit('event', { ...call, type: 'toolCall' })
      events.emit('event', { type: 'end', finish, usage })
      events.emit('end')
    }, (err: unknown) => { events.emit('error', err) })
    try {
      for await (const [event] of arriving) yield event
    } finally {
      this.modelStreams.delete(stream)
      leaving.abort()
    }
  }

  private answerProvider(stream: NonNullable<ModelProvider['stream']>): () => void {
    if (this.definition.manifest.provides === undefined) throw new Error('api.provider.answer 要先在清单里写 provides.provider;不写清单就用 api.providers.register')
    if (typeof stream !== 'function') throw new TypeError('api.provider.answer 要一个函数')
    if (this.providers.size > 0) throw new Error('api.provider.answer 只能叫一次')
    return this.register({ kind: 'modelAnswerer' }, (id) => { this.providers.set(id, stream) }, (id) => { this.providers.delete(id) })
  }

  private registerProvider({ stream, ...provider }: ModelProvider): () => void {
    if (this.definition.manifest.provides !== undefined) throw new Error('清单里写了 provides.provider,就不能再用 api.providers.register:这只扩展没人用时会停,register 的服务商会从菜单里消失')
    if ((stream === undefined) === (provider.baseUrl === undefined)) throw new Error(`服务商 ${provider.id} 要么给 baseUrl 和 format,要么给 stream,给一样`)
    return this.register({ kind: 'provider', provider: provider as Extract<Registration, { kind: 'provider' }>['provider'] }, (id) => { if (stream !== undefined) this.providers.set(id, stream) }, (id) => { this.providers.delete(id) })
  }

  showRecord(registration: number, seen: SessionRecordSeen): void {
    this.quietly('session observe failed', () => this.recordListeners.get(registration)?.(seen))
  }

  takeSettings(settings: Record<string, unknown>, keys: readonly string[]): void {
    this.settings = settings
    for (const listener of [...this.settingsListeners]) this.quietly('settings listener failed', () => listener(settings, keys))
  }

  takeTexts(texts: Readonly<Record<string, string>>): void {
    this.texts = texts
  }

  private quietly(message: string, run: () => unknown): void {
    void (async () => { await run() })().catch((err: unknown) => { this.log.warn(message, { err }) })
  }

  private register(as: Registration, keep: (registration: number) => void, forget: (registration: number) => void): () => void {
    const registration = this.nextRegistration++
    keep(registration)
    const accepted = this.peer.request(FROM_EXTENSION.register, { registration, as })
    this.registering.push(accepted)
    accepted.catch((err: unknown) => {
      forget(registration)
      this.log.warn('registration refused', { as, err })
    })
    return () => {
      forget(registration)
      this.peer.notify(FROM_EXTENSION.unregister, { registration })
    }
  }

  private registerStage(kind: StageMode, stage: Stage, given: readonly unknown[]): () => void {
    const [options, fn] = (given.length === 1 ? [{}, given[0]] : given) as [object, StageFn]
    if (!Object.hasOwn(STAGES, stage)) throw new Error(`没有 ${String(stage)} 这个时机,能用的是 ${REMOTE_STAGES.join('、')}`)
    if (!REMOTE_STAGES.includes(stage)) throw new Error(`时机 ${stage} 还不能用,能用的是 ${REMOTE_STAGES.join('、')}`)
    if (!STAGES[stage].modes.includes(kind)) throw new Error(`时机 ${stage} 只能 ${STAGES[stage].modes.join(' / ')},不能 ${kind}`)
    if (typeof fn !== 'function') throw new TypeError(`${kind}('${stage}', …) 的最后一格要是函数,条件写在它前面`)
    const called: StageFn = stage === 'contribute' ? (data, ctx) => this.contributing.run(true, () => fn(data, ctx)) : fn
    return this.register({ kind, stage, options } as Registration, (id) => { this.stageFns.set(id, called) }, (id) => { this.stageFns.delete(id) })
  }

  private api(): ExtensionApi {
    const { peer, definition: { manifest } } = this
    const stages: ExtensionStages = {
      transform: (stage: Stage, ...given: readonly unknown[]) => this.registerStage('transform', stage, given),
      observe: (stage: Stage, ...given: readonly unknown[]) => this.registerStage('observe', stage, given),
      answer: (stage: Stage, ...given: readonly unknown[]) => this.registerStage('answer', stage, given),
    }
    const requireSettings = (): Record<string, unknown> => {
      if (this.settings === null) throw new Error(`扩展 ${manifest.id} 的清单没有声明 settings,不能读写设置`)
      return this.settings
    }
    const api: ExtensionApi = {
      id: manifest.id,
      log: this.log,
      stages,
      sessions: {
        get: (sessionId) => peer.request(FROM_EXTENSION.sessionGet, { sessionId }),
        task: (sessionId) => peer.request(FROM_EXTENSION.sessionTask, { sessionId }),
        status: (sessionId) => peer.request(FROM_EXTENSION.sessionStatus, { sessionId }),
        children: (sessionId) => peer.request(FROM_EXTENSION.sessionChildren, { sessionId }),
        invalidate: (sessionId) => {
          if (this.contributing.getStore()) throw new Error('contribute 里不能喊 sessions.invalidate:它会让 contribute 再跑一遍')
          peer.notify(FROM_EXTENSION.sessionInvalidate, sessionId === undefined ? {} : { sessionId })
        },
        list: (filter = {}) => peer.request(FROM_EXTENSION.sessionList, filter),
        spaceOf: (sessionId) => peer.request(FROM_EXTENSION.sessionSpaceOf, { sessionId }),
        messagesOnBranch: (sessionId, branchId) => peer.request(FROM_EXTENSION.sessionMessages, { sessionId, branchId }),
        countTokens: (sessionId, messages, model) => peer.request(FROM_EXTENSION.sessionCountTokens, { sessionId, messages, ...(model === undefined ? {} : { model }) }),
        textOf: (sessionId, content) => peer.request(FROM_EXTENSION.sessionTextOf, { sessionId, content }),
        create: (input) => peer.request(FROM_EXTENSION.sessionCreate, input),
        send: (sessionId, text, options = {}) => peer.request(FROM_EXTENSION.sessionSend, { sessionId, text, ...options }),
        rename: async (sessionId, title) => { await peer.request(FROM_EXTENSION.sessionRename, { sessionId, title }) },
        stop: async (sessionId) => (await peer.request(FROM_EXTENSION.sessionStop, { sessionId })).stopped,
        notify: async (sessionId, { text, attachments }) => { await peer.request(FROM_EXTENSION.sessionNotify, { sessionId, text, ...(attachments === undefined ? {} : { attachments: [...attachments] }) }) },
        observe: (listener) => this.register({ kind: 'sessionRecords' }, (id) => { this.recordListeners.set(id, listener) }, (id) => { this.recordListeners.delete(id) }),
      },
      models: {
        complete: ({ signal, ...input }) => peer.request(FROM_EXTENSION.modelComplete, input, signal),
        stream: (input) => this.streamModel(input),
        list: (where = {}) => peer.request(FROM_EXTENSION.modelList, where),
      },
      providers: { register: (provider) => this.registerProvider(provider) },
      provider: { answer: (stream) => this.answerProvider(stream) },
      commands: { register: (command) => this.register({ kind: 'command', name: command.name }, (id) => { this.commands.set(id, command) }, (id) => { this.commands.delete(id) }) },
      storage: {
        ensureDir: (kind, name) => peer.request(FROM_EXTENSION.storageDir, { kind, name }),
        readJson: async <T>(kind: 'truth' | 'derived' | 'placed', name: string) => await peer.request(FROM_EXTENSION.storageReadJson, { kind, name }) as T | null,
        writeJson: async (kind, name, value) => { await peer.request(FROM_EXTENSION.storageWriteJson, { kind, name, value }) },
        writeText: (kind, name, text) => peer.request(FROM_EXTENSION.storageWriteText, { kind, name, text }),
        remove: async (kind, name) => { await peer.request(FROM_EXTENSION.storageRemove, { kind, name }) },
        list: (kind) => peer.request(FROM_EXTENSION.storageList, { kind }),
      },
      ledger: {
        read: (sessionId, options = {}) => peer.request(FROM_EXTENSION.ledgerRead, { sessionId, ...options }),
        append: (sessionId, record) => peer.request(FROM_EXTENSION.ledgerAppend, { sessionId, record }),
      },
      settings: {
        get: <T extends Record<string, unknown>>() => requireSettings() as T,
        patch: async (patch) => {
          requireSettings()
          await peer.request(FROM_EXTENSION.settingsPatch, { patch })
        },
        onChange: (listener) => {
          this.settingsListeners.add(listener)
          return () => { this.settingsListeners.delete(listener) }
        },
      },
      secrets: { get: async (name) => (await peer.request(FROM_EXTENSION.secretGet, { name })).value },
      texts: textsOver((name) => {
        if (!Object.hasOwn(this.texts, name)) throw new Error(`清单的 texts 里没有 ${name}`)
        return this.texts[name]
      }),
      process: { run: (command, args, options = {}) => peer.request(FROM_EXTENSION.processRun, { command, args: [...args], ...options }) },
      extensions: {
        has: async (id) => (await peer.request(FROM_EXTENSION.extensionHas, { id })).active,
        call: async <T>(id: string, method: string, input: Record<string, unknown>, options: { readonly signal?: AbortSignal } = {}) => await peer.request(FROM_EXTENSION.extensionCall, { id, method, input }, options.signal) as T,
      },
      onDispose: (dispose) => { this.disposers.push(dispose) },
    }
    return withClearRefusals(api)
  }
}

function withClearRefusals(api: ExtensionApi): ExtensionApi {
  return new Proxy(api, {
    get: (target, key) => {
      if (typeof key === 'symbol' || key in target || key === 'then') return Reflect.get(target, key) as unknown
      throw new Error(`api.${key} 还不能用,现在有的是 ${Object.keys(target).map((name) => `api.${name}`).join('、')}`)
    },
  })
}

function requireRemoteManifest(manifest: ExtensionManifest): void {
  const early = MANIFEST_FIELDS_NOT_REMOTE_YET.filter((field) => manifest[field] !== undefined)
  if (early.length > 0) throw new Error(`清单里的 ${early.join('、')} 还不能用`)
  if (manifest.settings !== undefined && typeof manifest.settings.schema?.safeParse !== 'function') throw new Error('settings 要写成 { version: 1, schema: z.object({ … }) },z 从 @onething/extension-sdk 引')
  if (manifest.settings !== undefined && !manifest.settings.schema.safeParse({}).success) throw new Error('settings.schema 的每一格都要有 .default(…) 或 .optional()')
  if (manifest.provides !== undefined) {
    const provided = providedProviderSchema.safeParse(manifest.provides.provider)
    if (!provided.success) throw new Error(`清单里的 provides.provider 不对:${problemsOf(provided.error)}`)
  }
  if (manifest.settings?.scope === 'space') throw new Error('settings 只能是全局一份,不能写 scope: space')
}

function onWire(manifest: ExtensionManifest): ManifestOnWire {
  const { id, name, version, description, dependencies, requires, storage, stages, texts, secrets, provides, replaces } = manifest
  const settings = manifest.settings === undefined ? undefined : { version: manifest.settings.version, schema: z.toJSONSchema(manifest.settings.schema, { io: 'input' }) }
  return JSON.parse(JSON.stringify({ id, name, version, description, dependencies, requires, storage, stages, texts, secrets, provides, replaces, settings })) as ManifestOnWire
}

function remoteLog(peer: ProtocolPeer): ExtensionLog {
  const at = (level: 'debug' | 'info' | 'warn' | 'error') => (message: string, fields?: Record<string, unknown>): void => {
    peer.notify(FROM_EXTENSION.log, { level, message: String(message), ...(fields === undefined ? {} : { fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value])) }) })
  }
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') }
}
