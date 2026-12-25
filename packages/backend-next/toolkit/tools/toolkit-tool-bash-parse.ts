import type { Node, Parser } from 'web-tree-sitter'

export type OpaqueShellReason = 'unparseable' | 'unsupported' | 'substitution' | 'subshell' | 'group' | 'assignment'

export interface ShellCommand {
  readonly words: readonly (string | null)[]
  readonly writes: readonly (string | null)[]
  readonly dynamicInput: boolean
}

export interface ShellStep {
  readonly connector: '&&' | '||' | null
  readonly negated: boolean
  readonly pipeline: readonly ShellCommand[]
}

export interface ShellStatement {
  readonly steps: readonly ShellStep[]
  readonly background: boolean
}

export type ParsedShell =
  | { readonly kind: 'statements'; readonly statements: readonly ShellStatement[] }
  | { readonly kind: 'opaque'; readonly reason: OpaqueShellReason }

const REASON_ANYWHERE: Readonly<Record<string, OpaqueShellReason>> = {
  command_substitution: 'substitution',
  process_substitution: 'substitution',
  subshell: 'subshell',
  compound_statement: 'group',
}

const WRITE_OPERATORS: ReadonlySet<string> = new Set(['>', '>>', '>|', '&>', '&>>'])
const DUPLICATE_OPERATORS: ReadonlySet<string> = new Set(['>&', '<&'])
const NON_WRITING_OPERATORS: ReadonlySet<string> = new Set(['<', '>&-', '<&-'])
const HEREDOC_PARTS: ReadonlySet<string> = new Set(['<<', '<<-', 'heredoc_start', 'heredoc_body', 'heredoc_end', 'file_redirect'])
const UNQUOTED_EXPANDING: ReadonlySet<string> = new Set(['$', '`', '*', '?', '[', '{', '}'])

class OpaqueShell extends Error {
  constructor(readonly reason: OpaqueShellReason) {
    super(reason)
  }
}

export function parseShell(parser: Parser, text: string): ParsedShell {
  const tree = parser.parse(text)
  if (tree === null) return { kind: 'opaque', reason: 'unparseable' }
  try {
    const root = tree.rootNode
    if (root.hasError || hasUncoveredText(root, text)) return { kind: 'opaque', reason: 'unparseable' }
    const anywhere = firstReasonAnywhere(root)
    if (anywhere !== null) return { kind: 'opaque', reason: anywhere }
    return { kind: 'statements', statements: statementsOf(root) }
  } catch (err) {
    if (err instanceof OpaqueShell) return { kind: 'opaque', reason: err.reason }
    throw err
  } finally {
    tree.delete()
  }
}

function hasUncoveredText(root: Node, text: string): boolean {
  const covered = new Uint8Array(text.length)
  const cover = (node: Node): void => {
    if (node.childCount === 0) covered.fill(1, node.startIndex, node.endIndex)
    else for (const child of node.children) cover(child)
  }
  cover(root)
  for (const node of root.descendantsOfType('redirected_statement')) {
    const dash = node === null ? null : droppedDash(node)
    if (dash !== null) covered.fill(1, dash, dash + 1)
  }
  const withoutContinuations = text.replace(/\\\n/g, '  ')
  for (let index = 0; index < withoutContinuations.length; index++) {
    if (covered[index] === 0 && withoutContinuations[index].trim() !== '') return true
  }
  return false
}

function droppedDash(statement: Node): number | null {
  const body = statement.childForFieldName('body')
  const [redirect] = statement.childrenForFieldName('redirect')
  if (body === null || redirect?.type !== 'heredoc_redirect') return null
  const gap = statement.text.slice(body.endIndex - statement.startIndex, redirect.startIndex - statement.startIndex)
  return /^[ \t]+-[ \t]+$/.test(gap) ? body.endIndex + gap.indexOf('-') : null
}

function firstReasonAnywhere(node: Node): OpaqueShellReason | null {
  const own = REASON_ANYWHERE[node.type]
  if (own !== undefined) return own
  for (const child of node.children) {
    const found = firstReasonAnywhere(child)
    if (found !== null) return found
  }
  return null
}

function statementsOf(program: Node): ShellStatement[] {
  return meaningful(program.namedChildren).map((child) => ({ steps: stepsOf(child), background: child.nextSibling?.type === '&' }))
}

function stepsOf(node: Node): ShellStep[] {
  switch (node.type) {
    case 'command': return [{ connector: null, negated: false, pipeline: [commandOf(node)] }]
    case 'pipeline': return [{ connector: null, negated: false, pipeline: meaningful(node.namedChildren).map(singleCommandOf) }]
    case 'list': return listStepsOf(node)
    case 'redirected_statement': return redirectedStepsOf(node)
    case 'negated_command': return negatedStepsOf(node)
    case 'variable_assignment':
    case 'variable_assignments': throw new OpaqueShell('assignment')
    default: throw new OpaqueShell('unsupported')
  }
}

function listStepsOf(node: Node): ShellStep[] {
  const [left, operator, right, ...rest] = meaningful(node.children)
  const connector = operator?.type === '&&' || operator?.type === '||' ? operator.type : null
  if (right === undefined || rest.length > 0 || connector === null) throw new OpaqueShell('unsupported')
  const rightSteps = stepsOf(right)
  if (rightSteps.length !== 1) throw new OpaqueShell('unsupported')
  return [...stepsOf(left), { ...rightSteps[0], connector }]
}

function redirectedStepsOf(node: Node): ShellStep[] {
  requireOnly(node, ['body', 'redirect'])
  const redirects = node.childrenForFieldName('redirect')
  const writes = redirects.flatMap(writesOf)
  const body = node.childForFieldName('body')
  if (body === null) return [{ connector: null, negated: false, pipeline: [{ words: [], writes, dynamicInput: false }] }]
  if (redirects.some((redirect) => redirect.startIndex < body.endIndex)) throw new OpaqueShell('unsupported')
  const steps = stepsOf(body)
  const last = steps[steps.length - 1]
  const lastCommand = last.pipeline[last.pipeline.length - 1]
  return [...steps.slice(0, -1), { ...last, pipeline: [...last.pipeline.slice(0, -1), { words: [...lastCommand.words, ...(droppedDash(node) === null ? [] : ['-'])], writes: [...lastCommand.writes, ...writes], dynamicInput: lastCommand.dynamicInput || redirects.some(isDynamicInput) }] }]
}

function negatedStepsOf(node: Node): ShellStep[] {
  const inner = meaningful(node.namedChildren)
  if (inner.length !== 1) throw new OpaqueShell('unsupported')
  const steps = stepsOf(inner[0])
  if (steps.length !== 1) throw new OpaqueShell('unsupported')
  return [{ ...steps[0], negated: true }]
}

function singleCommandOf(node: Node): ShellCommand {
  const steps = stepsOf(node)
  if (steps.length !== 1 || steps[0].pipeline.length !== 1) throw new OpaqueShell('unsupported')
  return steps[0].pipeline[0]
}

function commandOf(node: Node): ShellCommand {
  if (node.namedChildren.some((child) => child.type === 'variable_assignment')) throw new OpaqueShell('assignment')
  requireOnly(node, ['name', 'argument', 'redirect'])
  const name = node.childForFieldName('name')
  const nameWord = name === null ? [] : meaningful(name.namedChildren)
  return {
    words: [...(name === null ? [] : [nameWord.length === 1 ? literalOf(nameWord[0]) : null]), ...node.childrenForFieldName('argument').map(literalOf)],
    writes: node.childrenForFieldName('redirect').flatMap(writesOf),
    dynamicInput: node.childrenForFieldName('redirect').some(isDynamicInput),
  }
}

function writesOf(redirect: Node): (string | null)[] {
  switch (redirect.type) {
    case 'file_redirect': return fileRedirectWrites(redirect)
    case 'heredoc_redirect': return heredocWrites(redirect)
    case 'herestring_redirect': return []
    default: throw new OpaqueShell('unsupported')
  }
}

function fileRedirectWrites(redirect: Node): (string | null)[] {
  const operator = redirect.children.find((child) => !child.isNamed)?.type ?? ''
  const destinations = redirect.childrenForFieldName('destination')
  if (operator === '>&-' || operator === '<&-') return []
  if (destinations.length !== 1) throw new OpaqueShell('unparseable')
  const [destination] = destinations
  if (WRITE_OPERATORS.has(operator)) return [literalOf(destination)]
  if (NON_WRITING_OPERATORS.has(operator)) return []
  if (!DUPLICATE_OPERATORS.has(operator)) throw new OpaqueShell('unparseable')
  const target = literalOf(destination)
  if (destination.type === 'number' || target === '-' || operator === '<&') return []
  return [target]
}

function heredocWrites(redirect: Node): (string | null)[] {
  if (redirect.children.some((child) => !HEREDOC_PARTS.has(child.type))) throw new OpaqueShell('unparseable')
  return redirect.children.filter((child) => child.type === 'file_redirect').flatMap(fileRedirectWrites)
}

function isDynamicInput(redirect: Node): boolean {
  switch (redirect.type) {
    case 'file_redirect': return redirect.children.some((child) => child.type === '<')
    case 'heredoc_redirect': return redirect.children.some((child) => (child.type === 'heredoc_body' && child.namedChildren.some((part) => part.type !== 'heredoc_content')) || (child.type === 'file_redirect' && isDynamicInput(child)))
    case 'herestring_redirect': return redirect.namedChildren.some((child) => literalOf(child) === null)
    default: return true
  }
}

function requireOnly(node: Node, fields: readonly string[]): void {
  const allowed = new Set(fields.flatMap((field) => node.childrenForFieldName(field).map((child) => child.id)))
  if (meaningful(node.namedChildren).some((child) => !allowed.has(child.id))) throw new OpaqueShell('unsupported')
}

function meaningful(nodes: readonly Node[]): Node[] {
  return nodes.filter((node) => node.type !== 'comment')
}

function literalOf(node: Node): string | null {
  switch (node.type) {
    case 'word': return unquotedLiteral(node.text)
    case 'number': return node.text
    case 'raw_string': return node.text.slice(1, -1)
    case 'string': return node.namedChildren.every((child) => child.type === 'string_content') ? node.namedChildren.map((child) => doubleQuotedLiteral(child.text)).join('') : null
    case 'concatenation': {
      const parts = node.children.map(literalOf)
      return parts.every((part) => part !== null) ? parts.join('') : null
    }
    default: return null
  }
}

function unquotedLiteral(text: string): string | null {
  if (text.startsWith('~')) return null
  const out: string[] = []
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '\\') {
      index += 1
      if (index < text.length && text[index] !== '\n') out.push(text[index])
      continue
    }
    if (UNQUOTED_EXPANDING.has(char)) return null
    out.push(char)
  }
  return out.join('')
}

function doubleQuotedLiteral(text: string): string {
  return text.replace(/\\([$`"\\]|\n)/g, (_, escaped: string) => (escaped === '\n' ? '' : escaped))
}
