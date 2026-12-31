#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { tsImport } from 'tsx/esm/api'
import { BACKEND_NEXT, CONTRACT, EXTENSION_SDK, isMain, repoRoot, toPosix } from './lib/next-structure.mjs'
import { TypePrinter } from './lib/next-type-printer.mjs'
import { ApiNotes } from './lib/next-api-notes.mjs'
import { ShapeComparer } from './lib/next-type-shape.mjs'

const NAME = 'extension-api-gate'
const TOPICS_FILE = 'scripts/next-gate/extension-api-topics.json'
const DOC_DIR = `${BACKEND_NEXT}/extensions/external`
const SDK_API = `${EXTENSION_SDK}/extension-sdk-api.ts`
const DOC_CHECK_DIR = `${EXTENSION_SDK}/__api-doc__`
const NOTES_FILE = `${DOC_DIR}/external-api-notes.md`
const GENERATED = /^external-api(-(?!notes\.md$).+)?\.md$/
const INDEX_FILE = `${DOC_DIR}/external-api.md`
const TOPIC_MAX_CHARS = 16_000
const LANGUAGE = 'ts'
const EXAMPLE_HEADING = '## Example'
const SKILL_FILE = `${BACKEND_NEXT}/extensions/skills/skills-extension-creator.md`

const exampleOf = (id) => `example ${id}`
const docFileOf = (id) => `${DOC_DIR}/external-api-${id}.md`

const readNotes = (root) => fs.readFileSync(path.join(root, NOTES_FILE), 'utf8')
const readTopics = (root) => JSON.parse(fs.readFileSync(path.join(root, TOPICS_FILE), 'utf8'))

async function readRules(root) {
  const stages = await tsImport(path.join(root, CONTRACT, 'stages.ts'), import.meta.url)
  const protocol = await tsImport(path.join(root, CONTRACT, 'extension-protocol.ts'), import.meta.url)
  return { stages: stages.STAGES, mutable: stages.MUTABLE_FIELDS, appendable: stages.APPENDABLE_FIELDS, remote: protocol.REMOTE_STAGES, manifestNotYet: protocol.MANIFEST_FIELDS_NOT_REMOTE_YET }
}

function programOver(root, overlay) {
  const configFile = path.join(root, 'tsconfig.next.json')
  const { options } = ts.parseJsonConfigFileContent(ts.readConfigFile(configFile, ts.sys.readFile).config, ts.sys, root)
  const host = ts.createCompilerHost(options)
  const files = new Map(Object.entries(overlay).map(([file, text]) => [toPosix(path.join(root, file)), text]))
  const { readFile, fileExists, getSourceFile, directoryExists } = host
  host.fileExists = (file) => files.has(toPosix(file)) || fileExists(file)
  host.readFile = (file) => files.get(toPosix(file)) ?? readFile(file)
  host.directoryExists = (dir) => [...files.keys()].some((file) => file.startsWith(`${toPosix(dir)}/`)) || directoryExists(dir)
  host.getSourceFile = (file, language, onError) => (files.has(toPosix(file)) ? ts.createSourceFile(file, files.get(toPosix(file)), language, true) : getSourceFile(file, language, onError))
  return ts.createProgram([path.join(root, SDK_API), ...files.keys()], { ...options, noEmit: true }, host)
}

function typesIn(program, root, file) {
  const source = program.getSourceFile(path.join(root, file))
  if (source === undefined) throw new Error(`读不到 ${file}`)
  const checker = program.getTypeChecker()
  return new Map(source.statements.filter((node) => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)).map((node) => [node.name.text, checker.getSymbolAtLocation(node.name)]))
}

function surfaceOf(program, root) {
  const checker = program.getTypeChecker()
  const types = typesIn(program, root, SDK_API)
  return (name) => (types.has(name) ? checker.getDeclaredTypeOfSymbol(types.get(name)) : null)
}

function stageTypes(program, root) {
  const checker = program.getTypeChecker()
  const data = checker.getDeclaredTypeOfSymbol(typesIn(program, root, `${CONTRACT}/stages.ts`).get('StageData'))
  return new Map(data.getProperties().map((prop) => [prop.name, checker.getTypeOfSymbol(prop)]))
}

function coverage(topics, typeNamed) {
  const problems = []
  const placed = new Map()
  for (const { id, entries = [] } of topics.topics) {
    for (const entry of entries) {
      if (placed.has(entry)) problems.push(`${entry} 归了两块:${placed.get(entry)} 与 ${id}`)
      placed.set(entry, id)
    }
  }
  const known = new Set()
  for (const owner of ['ExtensionDefinition', 'ExtensionApi']) {
    for (const { name } of typeNamed(owner).getProperties()) {
      const key = `${owner}.${name}`
      known.add(key)
      if (placed.has(key) && Object.hasOwn(topics.notPublic, key)) problems.push(`${key} 既归了块,又在「先不公开」里`)
      if (!placed.has(key) && !Object.hasOwn(topics.notPublic, key)) problems.push(`${key} 没有归到任何一块。在 ${TOPICS_FILE} 里写它归哪块,或写进 notPublic 并说明为什么`)
    }
  }
  for (const key of placed.keys()) if (!known.has(key)) problems.push(`${TOPICS_FILE} 里的 ${key} 在代码里没有了`)
  return problems
}

const seconds = (ms) => (Number.isFinite(ms) ? `${ms / 1_000} s` : 'no limit')
const FAILURE = { keep: 'nothing is changed', veto: 'the tool is blocked', fail: 'the turn fails' }

function momentText(stage, data, rules, notes) {
  const { budgetMs, onFail, modes } = rules.stages[stage]
  const lines = [`## ${stage}`, '', `${modes.map((mode) => `\`${mode}\``).join(' or ')}. Time: ${seconds(budgetMs)}. When the handler fails: ${FAILURE[onFail]}. Data: \`${data}\`.`]
  if (modes.includes('transform')) {
    const adds = rules.appendable[stage] ?? []
    lines.push('', `Can return: ${rules.mutable[stage].map((field) => `\`${field}\`${adds.includes(field) ? ' (adds to what is there)' : ''}`).join(', ')}.`)
  }
  const said = notes.textOf(stage)
  if (said) lines.push('', said)
  return lines.join('\n')
}

export function render({ program, root, topics, rules, notes }) {
  const typeNamed = surfaceOf(program, root)
  const problems = coverage(topics, typeNamed)
  const notPublic = { ...topics.notPublic, ...Object.fromEntries(rules.manifestNotYet.map((field) => [`ExtensionManifest.${field}`, '外部扩展的清单还不能写'])) }
  const printer = new TypePrinter({ program, root, notPublic, notes })
  const homes = new Map(topics.topics.flatMap(({ id, types = [] }) => types.map((name) => [name, id])))
  const seen = new Map()
  const stages = stageTypes(program, root)
  const files = new Map()
  const pieces = []
  for (const { id, when, entries = [], types = [], moments } of topics.topics) {
    const owners = [...new Set(entries.map((entry) => entry.split('.')[0]))]
    const roots = owners.map((owner) => ({ name: owner, entries: entries.filter((entry) => entry.startsWith(`${owner}.`)).map((entry) => entry.slice(owner.length + 1)) }))
    const away = Object.fromEntries([...homes].filter(([, home]) => home !== id))
    const elsewhere = { ...topics.explainedElsewhere, ...away }
    problems.push(...types.filter((name) => !seen.has(name)).map((name) => `${id} 要写 ${name},前面的块里没有用到它`))
    const symbols = [...(moments ? rules.remote.map((stage) => stages.get(stage).symbol) : []), ...types.flatMap((name) => seen.get(name) ?? [])]
    const printed = printer.topic(roots, symbols, typeNamed, elsewhere)
    for (const symbol of printed.elsewhere) seen.set(symbol.name, symbol)
    const pointers = printed.elsewhere.filter(({ name }) => Object.hasOwn(away, name)).map(({ name }) => `\`${name}\`: see \`extension api ${away[name]}\`.`)
    problems.push(...printed.problems.map((problem) => `${id}:${problem}`))
    const text = [
      `# ${id}`, '', `${when[0].toUpperCase()}${when.slice(1)}.`, '',
      ...(notes.textOf(id) ? [notes.textOf(id), ''] : []),
      ...(moments ? rules.remote.flatMap((stage) => [momentText(stage, stages.get(stage).symbol.name, rules, notes), '']) : []),
      ...(moments ? ['## Types', ''] : []),
      ...(pointers.length > 0 ? [...pointers, ''] : []),
      `\`\`\`${LANGUAGE}`, printed.text, '```', '',
      ...(notes.textOf(exampleOf(id)) ? [EXAMPLE_HEADING, '', notes.textOf(exampleOf(id)), ''] : []),
    ].join('\n')
    if (text.length > TOPIC_MAX_CHARS) problems.push(`${id} 有 ${text.length} 个字符,超过 ${TOPIC_MAX_CHARS},拆成两块`)
    files.set(docFileOf(id), text)
    pieces.push({ id, roots, away: elsewhere, types: types.flatMap((name) => seen.get(name) ?? []), elsewhere: printed.elsewhere, names: printed.names, moments: moments === true })
  }
  problems.push(...notes.against(printer.fields.values(), [...topics.topics.flatMap(({ id, moments, entries }) => (moments || entries === undefined ? [id] : [id, exampleOf(id)])), ...rules.remote]))
  files.set(INDEX_FILE, [
    '# Extension API', '', '`extension api <name>` prints one of these in full.', '',
    ...topics.topics.map(({ id, when }) => `- \`${id}\`: ${when}`),
    '- `tools`: the tools the model has in this conversation and their arguments', '',
    '`api.ledger` and `api.sessions.observe` exist but will still change. Do not use them.', '',
  ].join('\n'))
  return { files, pieces, fields: printer.fields, notes, notPublic, problems }
}

const blocksIn = (text) => [...text.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map((match) => match[1])

export function codeIn(text) {
  return blocksIn(text.split(`\n${EXAMPLE_HEADING}\n`)[0]).join('\n')
}

function examplesIn(files, skill) {
  return [
    ...[...files].flatMap(([file, text]) => blocksIn(text.split(`\n${EXAMPLE_HEADING}\n`)[1] ?? '').map((code) => ({ file, code }))),
    ...blocksIn(skill).map((code) => ({ file: SKILL_FILE, code })),
  ].map(({ file, code }, at) => ({ file, code, checkedAs: `${DOC_CHECK_DIR}/example-${at}.ts` }))
}

export function compareWithCode({ root, overlay, rendered, rules, skill }) {
  const examples = examplesIn(rendered.files, skill)
  const checks = Object.fromEntries(examples.map(({ checkedAs, code }) => [checkedAs, code]))
  for (const { id, elsewhere } of rendered.pieces) {
    const imports = elsewhere.map((symbol) => {
      const file = toPosix(path.relative(path.join(root, DOC_CHECK_DIR), symbol.declarations[0].getSourceFile().fileName)).replace(/\.ts$/, '.js')
      return `import type { ${symbol.name} } from '${file.startsWith('.') ? file : `./${file}`}'`
    })
    const body = codeIn(rendered.files.get(docFileOf(id))).replace(/^(interface|type) /gm, 'export $1 ')
    checks[`${DOC_CHECK_DIR}/${id}.ts`] = [`import type { z } from 'zod'`, ...imports.filter((line) => !new RegExp(`^export (interface|type) ${/\{ (\w+) \}/.exec(line)[1]}\\b`, 'm').test(body)), body].join('\n')
  }
  const program = programOver(root, { ...overlay, ...checks })
  const checker = program.getTypeChecker()
  const problems = []
  const mistakes = (file) => {
    const source = program.getSourceFile(path.join(root, file))
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, ' '))
  }
  for (const { file, code, checkedAs } of examples) {
    const name = /\bid: '([^']+)'/.exec(code)?.[1] ?? code.split('\n')[0]
    problems.push(...mistakes(checkedAs).map((problem) => `${file} 的例子 ${name} 类型不对:${problem}`))
    if (!code.includes('export default defineExtension(')) problems.push(`${file} 的例子 ${name} 不是一整只扩展,照抄跑不起来`)
  }
  const typeNamed = surfaceOf(program, root)
  const stages = stageTypes(program, root)
  for (const { id, roots, types, away, moments } of rendered.pieces) {
    const file = `${DOC_CHECK_DIR}/${id}.ts`
    problems.push(...mistakes(file).map((problem) => `${id} 单独拿出来编译不过:${problem}`))
    const written = typesIn(program, root, file)
    const comparer = new ShapeComparer(checker, { notPublic: rendered.notPublic, elsewhere: away })
    for (const { name, entries } of roots) {
      if (!written.has(name)) { problems.push(`${id}:文档里没有 ${name}`); continue }
      const documented = checker.getDeclaredTypeOfSymbol(written.get(name))
      for (const entry of entries) {
        const [real, shown] = [typeNamed(name), documented].map((type) => type.getProperty(entry))
        if (shown === undefined) problems.push(`${id}:${name}.${entry}:代码里有,文档里没有`)
        else if (real !== undefined) problems.push(...comparer.differences(checker.getTypeOfSymbol(real), checker.getTypeOfSymbol(shown), `${id}:${name}.${entry}`))
      }
    }
    for (const symbol of types) {
      const real = typesIn(program, root, toPosix(path.relative(root, symbol.declarations[0].getSourceFile().fileName))).get(symbol.name)
      if (written.has(symbol.name)) problems.push(...comparer.differences(...[real, written.get(symbol.name)].map((one) => checker.getDeclaredTypeOfSymbol(one)), `${id}:${symbol.name}`))
      else problems.push(`${id}:${symbol.name} 没写`)
    }
    for (const stage of moments ? rules.remote : []) {
      const real = stages.get(stage)
      const documented = written.get(real.symbol.name)
      if (documented === undefined) problems.push(`${id}:时机 ${stage} 的 ${real.symbol.name} 没写`)
      else problems.push(...comparer.differences(real, checker.getDeclaredTypeOfSymbol(documented), `${id}:${stage}`))
    }
  }
  return [...new Set(problems)]
}

function stale(root, files) {
  const dir = path.join(root, DOC_DIR)
  const present = fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => GENERATED.test(file)).map((file) => `${DOC_DIR}/${file}`) : []
  return [
    ...[...files].filter(([file, text]) => !fs.existsSync(path.join(root, file)) || fs.readFileSync(path.join(root, file), 'utf8') !== text).map(([file]) => `${file} 和代码对不上,跑 bun run next:extension-api 重新生成`),
    ...present.filter((file) => !files.has(file)).map((file) => `${file} 已经没有对应的块了,跑 bun run next:extension-api 会删掉它`),
  ]
}

async function run({ root = repoRoot, overlay = {}, topics = readTopics(root), notes = readNotes(root), skill = fs.readFileSync(path.join(root, SKILL_FILE), 'utf8'), edit = (rendered) => rendered }) {
  const rules = await readRules(root)
  const rendered = edit(render({ program: programOver(root, overlay), root, topics, rules, notes: new ApiNotes(notes) }))
  return { rendered, problems: [...rendered.problems, ...compareWithCode({ root, overlay, rendered, rules, skill })] }
}

async function selfTest() {
  const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8')
  const changed = (file, from, to) => {
    const text = read(file)
    if (!text.includes(from)) throw new Error(`自检要改的那句不在 ${file} 里了:${from}`)
    return { [file]: text.replace(from, to) }
  }
  const without = (id, line) => ({ files, ...rest }) => {
    const text = files.get(docFileOf(id))
    if (!line.test(text)) throw new Error(`自检要删的那行不在 ${id} 里了:${line}`)
    return { ...rest, files: new Map([...files, [docFileOf(id), text.replace(line, '')]]) }
  }
  const topics = readTopics(repoRoot)
  const notes = readNotes(repoRoot)
  const said = '- `needsKey`:'
  if (!notes.includes(said)) throw new Error(`自检要改的那句不在说明里了:${said}`)
  const cases = [
    ['加了一样能力没归块', { overlay: changed(SDK_API, 'export interface ExtensionApi {', 'export interface ExtensionApi {\n  readonly clipboard: { read(): Promise<string> }') }, /ExtensionApi\.clipboard 没有归到任何一块/],
    ['块里漏归一格', { topics: { ...topics, topics: topics.topics.map((topic) => ({ ...topic, entries: topic.entries?.filter((entry) => entry !== 'ExtensionApi.storage') })) } }, /ExtensionApi\.storage 没有归到任何一块/],
    ['文档少一个可以不给的字段', { edit: without('providers', /^ *needsKey\?: boolean.*\n/m) }, /needsKey:代码里有,文档里没有/],
    ['文档少一个方法', { edit: without('sessions', /^ *stop\(sessionId: string\): Promise<boolean>.*\n/m) }, /ExtensionApi\.sessions\.stop:代码里有,文档里没有/],
    ['文档少一整个类型', { edit: ({ files, ...rest }) => ({ ...rest, files: new Map([...files].map(([file, text]) => [file, text.replace(/interface FoldedMeta \{[\s\S]*?\n\}\n/, '')])) }) }, /Cannot find name 'FoldedMeta'/],
    ['类型看不出是什么', { overlay: changed(SDK_API, 'rename(sessionId: string, title: string)', 'rename(sessionId: string, title: any)') }, /类型是 any/],
    ['加了一格没写说明', { overlay: changed(`${CONTRACT}/extension-models.ts`, '  tools: z.boolean().optional(),', '  tools: z.boolean().optional(),\n  voice: z.boolean().optional(),') }, /OfferedModelGiven 有 1 格没说明:voice/],
    ['说明里多一格', { notes: notes.replace(said, `- \`needsVoice\`: Speaks.\n${said}`) }, /ModelProvider\.needsVoice 在接口里没有了/],
    ['例子写错一格', { notes: notes.replace("format: 'openai-chat',", "formats: 'openai-chat',") }, /的例子 acme 类型不对/],
    ['一块没有例子', { notes: notes.replace('# example basics\n', '# exampl basics\n') }, /缺「# example basics」这一节/],
    ['一块的规则没写', { notes: notes.replace('# providers\n', '# provider\n') }, /缺「# providers」这一节/],
  ]
  for (const [name, input, expected] of cases) {
    const { problems } = await run(input)
    if (!problems.some((problem) => expected.test(problem))) throw new Error(`自检「${name}」该红没红。得到:${problems.slice(0, 5).join(' | ') || '(全绿)'}`)
  }
  const { rendered } = await run({ overlay: changed(`${CONTRACT}/extension-models.ts`, '  tools: z.boolean().optional(),', '  tools: z.boolean().optional(),\n  voice: z.boolean().optional(),') })
  if (!stale(repoRoot, rendered.files).some((problem) => problem.includes('external-api-providers.md'))) throw new Error('自检「改了类型没重新生成」该红没红')
  console.log(`[${NAME}] self-test ok — ${cases.length + 1} 种漏法都红`)
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) await selfTest()
  else {
    const { rendered: { files, pieces, fields, notes }, problems } = await run({})
    if (args.includes('--write') && problems.length === 0) {
      for (const file of fs.readdirSync(path.join(repoRoot, DOC_DIR))) if (GENERATED.test(file) && !files.has(`${DOC_DIR}/${file}`)) fs.rmSync(path.join(repoRoot, DOC_DIR, file))
      for (const [file, text] of files) fs.writeFileSync(path.join(repoRoot, file), text)
    }
    if (args.includes('--list') || args.includes('--write')) for (const { id, names } of pieces) console.log(`[${NAME}] ${id}: ${names.length} 个类型,${files.get(docFileOf(id)).length} 个字符`)
    const all = [...problems, ...stale(repoRoot, files)]
    if (all.length > 0) {
      console.error(`[${NAME}] failed: ${all.length} 处\n${all.map((problem) => `  ${problem}`).join('\n')}`)
      process.exit(1)
    }
    console.log(`[${NAME}] ok — ${pieces.length} 块与代码一致,没有漏;${fields.size} 格里 ${notes.plainCount()} 格算「看名字就懂」,没写说明`)
  }
}
