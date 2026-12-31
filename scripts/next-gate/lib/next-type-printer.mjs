import path from 'node:path'
import ts from 'typescript'
import { byCodeUnit, toPosix } from './next-structure.mjs'

const isObject = (type) => (type.flags & ts.TypeFlags.Object) !== 0
const isLiteral = (type) => (type.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral)) !== 0
const isUndefined = (type) => (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0
const isTypeParameter = (type) => (type.flags & ts.TypeFlags.TypeParameter) !== 0
const LINE_MAX = 110
const keyText = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`)
const isBrand = (type) => isObject(type) && type.getProperties().length > 0 && type.getProperties().every((prop) => prop.escapedName.startsWith('__@'))
const withoutBrands = (type) => (type.isIntersection() ? type.types.filter((member) => !isBrand(member)) : [type])

export class TypePrinter {
  constructor({ program, root, notPublic, notes }) {
    this.checker = program.getTypeChecker()
    this.root = `${toPosix(root)}/packages/`
    this.notPublic = notPublic
    this.notes = notes
    this.fields = new Map()
    this.symbols = new Map()
    this.at = []
    this.orders = constOrders(program, (file) => this.isOurs(file))
  }

  topic(roots, extra, typeNamed, elsewhere) {
    this.elsewhere = elsewhere
    this.found = new Map()
    this.waiting = []
    this.problems = []
    const blocks = roots.map(({ name, entries }) => this.interfaceText(name, this.within(name, () => this.members(typeNamed(name), name, (member) => entries.includes(member)))))
    for (const symbol of extra) this.nameOf(symbol)
    for (let next = this.waiting.shift(); next !== undefined; next = this.waiting.shift()) blocks.push(this.described(next))
    const found = [...this.found.values()]
    return { text: blocks.join('\n\n'), names: [...this.found.keys()], elsewhere: found.filter(({ outside }) => outside).map(({ symbol }) => symbol), problems: this.problems }
  }

  described(symbol) {
    const known = this.symbols.get(symbol.name)
    if (known !== undefined && known !== symbol) this.problems.push(`两块里有两个不同的 ${symbol.name},说明会对不上`)
    this.symbols.set(symbol.name, symbol)
    const said = this.notes.typeNote(symbol.name)
    const text = this.within(symbol.name, () => this.definition(symbol))
    return said === null ? text : `// ${said}\n${text}`
  }

  within(key, run) {
    this.at.push(key)
    try {
      return run()
    } finally {
      this.at.pop()
    }
  }

  isOurs(fileName) {
    return toPosix(fileName).startsWith(this.root) && !fileName.includes('node_modules')
  }

  declarationOf(symbol) {
    return symbol?.declarations?.find((node) => (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && this.isOurs(node.getSourceFile().fileName))
  }

  symbolAt(node) {
    const symbol = this.checker.getSymbolAtLocation(node)
    return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? this.checker.getAliasedSymbol(symbol) : symbol
  }

  nameOf(symbol) {
    const { name } = symbol
    const known = this.found.get(name)
    if (known !== undefined && known.symbol !== symbol) this.problems.push(`同一块里有两个不同的 ${name}:${this.fileOf(known.symbol)} 与 ${this.fileOf(symbol)}`)
    if (known === undefined) {
      const outside = Object.hasOwn(this.elsewhere, name)
      this.found.set(name, { symbol, outside })
      if (!outside) this.waiting.push(symbol)
    }
    return name
  }

  fileOf(symbol) {
    return path.basename(this.declarationOf(symbol)?.getSourceFile().fileName ?? '?')
  }

  definition(symbol) {
    const node = this.declarationOf(symbol)
    const generics = this.genericsText(node.typeParameters)
    if (ts.isInterfaceDeclaration(node)) return this.interfaceText(`${symbol.name}${generics}`, this.members(this.checker.getDeclaredTypeOfSymbol(symbol), symbol.name))
    const type = this.checker.getTypeFromTypeNode(node.type)
    const expanded = !ts.isTypeReferenceNode(node.type) || this.namedBy(node.type) === null
    if (expanded && this.isPlainObject(type)) return this.interfaceText(`${symbol.name}${generics}`, this.members(type, symbol.name))
    const text = this.text(type, node.type, symbol)
    return `type ${symbol.name}${generics} =${text.startsWith('\n') ? '' : ' '}${text}`
  }

  interfaceText(name, members) {
    return `interface ${name} {\n${members.map((member) => `  ${indented(member)}\n`).join('')}}`
  }

  isPlainObject(type) {
    return (isObject(type) || type.isIntersection()) && !this.checker.isArrayType(type) && !this.checker.isTupleType(type) && type.getCallSignatures().length === 0
      && type.getProperties().length > 0 && withoutBrands(type).length === (type.isIntersection() ? type.types.length : 1) && this.outsideName(type) === null
  }

  members(type, owner, pick = () => true) {
    const indexed = this.checker.getIndexInfosOfType(type).map(({ keyType, type: value }) => `[key: ${this.text(keyType)}]: ${this.text(value)}`)
    return [...type.getProperties().filter((prop) => !prop.name.startsWith('__@') && !Object.hasOwn(this.notPublic, `${owner}.${prop.name}`) && pick(prop.name)).map((prop) => this.within(prop.name, () => this.notedMember(prop))), ...indexed]
  }

  notedMember(prop) {
    const [type, ...keys] = this.at
    const key = keys.join('.')
    this.fields.set(`${type}\n${key}`, { type, key })
    const said = this.notes.fieldNote(type, key)
    const text = this.memberText(prop)
    if (said === null) return text
    return text.includes('\n') ? `// ${said}\n${text}` : `${text} // ${said}`
  }

  memberText(prop) {
    const node = prop.valueDeclaration
    const type = this.checker.getTypeOfSymbol(prop)
    const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0
    const signatures = (optional && type.isUnion() ? type.types.find((member) => !isUndefined(member)) : type).getCallSignatures()
    const name = `${keyText(prop.name)}${optional ? '?' : ''}`
    if ((prop.flags & ts.SymbolFlags.Method) !== 0 && signatures.length > 0) return signatures.map((signature) => `${name}${this.signatureText(signature, ': ')}`).join('\n')
    return `${name}:${spaced(this.declaredText(type, node !== undefined && ts.isPropertySignature(node) ? node.type : undefined, optional))}`
  }

  declaredText(type, node, optional = false) {
    if (node !== undefined) {
      const declared = this.checker.getTypeFromTypeNode(node)
      if (declared === type || (optional && this.checker.getNonNullableType(declared) === this.checker.getNonNullableType(type))) return this.text(declared, node)
    }
    if (!optional || !type.isUnion()) return this.text(type)
    return this.unionText(this.inOrder(type.types.filter((member) => !isUndefined(member))))
  }

  genericsText(nodes) {
    if (nodes === undefined || nodes.length === 0) return ''
    return `<${nodes.map((node) => `${node.name.text}${node.constraint === undefined ? '' : ` extends ${this.text(this.checker.getTypeFromTypeNode(node.constraint), node.constraint)}`}`).join(', ')}>`
  }

  signatureText(signature, arrow) {
    const declaration = signature.getDeclaration()
    const params = signature.getParameters().map((param) => {
      const node = param.valueDeclaration
      const optional = node !== undefined && ts.isParameter(node) && this.checker.isOptionalParameter(node)
      return this.within(param.name, () => `${param.name}${optional ? '?' : ''}:${spaced(this.declaredText(this.checker.getTypeOfSymbol(param), node?.type, optional))}`)
    })
    return `${this.genericsText(declaration?.typeParameters)}(${params.join(', ')})${arrow}${this.declaredText(signature.getReturnType(), declaration?.type)}`
  }

  namedBy(node) {
    if (!ts.isTypeReferenceNode(node)) return null
    const symbol = this.symbolAt(node.typeName)
    const declaration = this.declarationOf(symbol)
    if (declaration === undefined) return null
    if (node.typeArguments === undefined) return { symbol, args: [] }
    return node.typeArguments.some((arg) => this.hasTypeParameter(arg)) ? { symbol, args: [...node.typeArguments] } : null
  }

  hasTypeParameter(node) {
    let found = false
    const visit = (at) => {
      if (ts.isTypeReferenceNode(at) && isTypeParameter(this.checker.getTypeFromTypeNode(at))) found = true
      if (!found) ts.forEachChild(at, visit)
    }
    visit(node)
    return found
  }

  text(given, givenNode, self) {
    const node = givenNode === undefined ? undefined : unwrapped(givenNode)
    if (node !== undefined) {
      const named = this.namedBy(node)
      if (named !== null && named.symbol !== self) {
        const args = named.args.map((arg) => this.text(this.checker.getTypeFromTypeNode(arg), arg))
        return `${this.nameOf(named.symbol)}${args.length === 0 ? '' : `<${args.join(', ')}>`}`
      }
      if (ts.isArrayTypeNode(node)) return this.arrayText(this.text(this.checker.getTypeFromTypeNode(node.elementType), node.elementType))
      if (ts.isUnionTypeNode(node)) return this.unionText(node.types.map((member) => this.text(this.checker.getTypeFromTypeNode(member), member)))
      if (ts.isTypeReferenceNode(node) && node.typeName.getText() === 'Readonly' && this.hasTypeParameter(node)) return `Readonly<${this.text(this.checker.getTypeFromTypeNode(node.typeArguments[0]), node.typeArguments[0])}>`
      if (ts.isIndexedAccessTypeNode(node) && this.hasTypeParameter(node)) return `${this.text(this.checker.getTypeFromTypeNode(node.objectType), node.objectType)}[${this.text(this.checker.getTypeFromTypeNode(node.indexType), node.indexType)}]`
    }
    return this.typeText(given, node, self)
  }

  typeText(type, node, self) {
    const { checker } = this
    if ((type.flags & ts.TypeFlags.Any) !== 0) {
      this.problems.push(`有一处类型是 any,读的人看不出是什么:${node?.getText().slice(0, 80) ?? '(推出来的)'}`)
      return 'any'
    }
    if (isTypeParameter(type)) return type.symbol.name
    const alias = type.aliasSymbol
    if (alias !== undefined && alias !== self && (type.aliasTypeArguments?.length ?? 0) === 0 && this.declarationOf(alias) !== undefined) return this.nameOf(alias)
    if (type.isStringLiteral()) return `'${type.value}'`
    if (type.isUnion()) return this.unionText(this.inOrder(type.types))
    if (type.isIntersection()) {
      const kept = withoutBrands(type)
      return kept.length === 1 ? this.typeText(kept[0], undefined, self) : this.objectText(type)
    }
    if (!isObject(type)) return checker.typeToString(type)
    if (checker.isArrayType(type)) return this.arrayText(this.text(checker.getTypeArguments(type)[0]))
    if (checker.isTupleType(type)) return `[${checker.getTypeArguments(type).map((member) => this.text(member)).join(', ')}]`
    const outside = this.outsideName(type)
    if (outside !== null) {
      const argNodes = node !== undefined && ts.isTypeReferenceNode(node) ? node.typeArguments : undefined
      const args = outside.args.map((arg, at) => this.text(arg, argNodes?.length === outside.args.length ? argNodes[at] : undefined))
      return `${outside.name}${args.length === 0 ? '' : `<${args.join(', ')}>`}`
    }
    if (type.symbol !== self && (type.symbol?.flags & ts.SymbolFlags.Interface) !== 0 && this.declarationOf(type.symbol) !== undefined && checker.getTypeArguments(type).length === 0) return this.nameOf(type.symbol)
    const signatures = type.getCallSignatures()
    if (signatures.length === 1 && type.getProperties().length === 0) return this.signatureText(signatures[0], ' => ')
    return this.objectText(type)
  }

  outsideName(type) {
    if (type.aliasSymbol?.name === 'Record' && this.declarationOf(type.aliasSymbol) === undefined) return { name: 'Record', args: type.aliasTypeArguments }
    const declaration = type.symbol?.declarations?.[0]
    if (declaration === undefined || (type.symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class)) === 0) return null
    const { fileName } = declaration.getSourceFile()
    if (this.isOurs(fileName)) return null
    if (fileName.includes('/node_modules/zod/')) return { name: `z.${type.symbol.name}`, args: [] }
    const count = declaration.typeParameters?.filter((param) => param.default === undefined).length ?? 0
    return { name: type.symbol.name, args: this.checker.getTypeArguments(type).slice(0, count) }
  }

  objectText(type) {
    const members = this.members(type, '')
    const [only] = this.checker.getIndexInfosOfType(type)
    if (only !== undefined && members.length === 1) return `Record<${this.text(only.keyType)}, ${this.text(only.type)}>`
    if (members.length === 0) return '{}'
    const line = `{ ${members.join('; ')} }`
    return line.length <= LINE_MAX && !/\n|\/\//.test(line) ? line : `{\n${members.map((member) => `  ${indented(member)}\n`).join('')}}`
  }

  arrayText(element) {
    return /[|&]|=>/.test(withoutNested(withoutNotes(element))) ? `(${element})[]` : `${element}[]`
  }

  inOrder(types) {
    const literals = types.filter(isLiteral)
    const texts = literals.map(({ value }) => (typeof value === 'string' ? `'${value}'` : String(value)))
    const declared = this.orders.get(JSON.stringify([...texts].sort(byCodeUnit)))
    const booleans = types.filter((type) => (type.flags & ts.TypeFlags.BooleanLiteral) !== 0)
    const rest = types.filter((type) => !literals.includes(type) && !booleans.includes(type))
    return [
      ...(declared ?? [...texts].sort(byCodeUnit)),
      ...(booleans.length === 2 ? ['boolean'] : booleans.map((type) => this.checker.typeToString(type))),
      ...rest.map((type) => this.typeText(type)).sort((a, b) => Number(a === 'null' || a === 'undefined') - Number(b === 'null' || b === 'undefined') || byCodeUnit(a, b)),
    ]
  }

  unionText(members) {
    const parts = [...new Set(members)].map((member) => (/=>/.test(withoutNested(withoutNotes(member))) ? `(${member})` : member))
    const line = parts.join(' | ')
    return parts.length > 1 && (line.includes('\n') || (line.length > LINE_MAX && line.includes('{'))) ? parts.map((part) => `\n  | ${indented(indented(part))}`).join('') : line
  }
}

const spaced = (text) => (text.startsWith('\n') ? text : ` ${text}`)
const withoutNotes = (text) => text.replace(/\/\/.*$/gm, '')
const indented = (text) => text.replaceAll('\n', '\n  ')

function unwrapped(node) {
  if (ts.isParenthesizedTypeNode(node)) return unwrapped(node.type)
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword) return unwrapped(node.type)
  return node
}

function withoutNested(text) {
  let depth = 0
  let out = ''
  for (const [at, char] of [...text].entries()) {
    if ('{(<['.includes(char)) depth += 1
    if (depth === 0) out += char
    if (')}]'.includes(char) || (char === '>' && text[at - 1] !== '=')) depth -= 1
  }
  return out
}

function constOrders(program, isOurs) {
  const orders = new Map()
  const visit = (node) => {
    if (ts.isAsExpression(node) && ts.isArrayLiteralExpression(node.expression) && node.type.getText() === 'const' && node.expression.elements.length > 0 && node.expression.elements.every((element) => ts.isStringLiteral(element))) {
      const texts = node.expression.elements.map((element) => `'${element.text}'`)
      orders.set(JSON.stringify([...texts].sort(byCodeUnit)), texts)
    }
    ts.forEachChild(node, visit)
  }
  for (const file of program.getSourceFiles()) if (isOurs(file.fileName)) visit(file)
  return orders
}
