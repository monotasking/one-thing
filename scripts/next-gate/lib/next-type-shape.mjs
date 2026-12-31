import ts from 'typescript'

const isObject = (type) => (type.flags & ts.TypeFlags.Object) !== 0
const isBrand = (prop) => prop.name.startsWith('__@')

export class ShapeComparer {
  constructor(checker, { notPublic, elsewhere }) {
    this.checker = checker
    this.notPublic = notPublic
    this.elsewhere = elsewhere
    this.same = new Map()
  }

  differences(real, documented, where) {
    this.found = []
    this.compare(real, documented, where, null)
    return this.found
  }

  compare(real, documented, where, owner) {
    if (real === documented) return true
    if (real.symbol !== undefined && real.symbol.name === documented.symbol?.name && Object.hasOwn(this.elsewhere, real.symbol.name)) return true
    const before = this.found.length
    const pairs = this.same.get(real) ?? new Set()
    if (pairs.has(documented)) return true
    this.same.set(real, pairs.add(documented))
    this.compareParts(real, documented, where, owner)
    const equal = this.found.length === before
    if (!equal) pairs.delete(documented)
    return equal
  }

  differ(where, why) {
    this.found.push(`${where}:${why}`)
  }

  compareParts(real, documented, where, owner) {
    const { checker } = this
    if (real.isUnion() || documented.isUnion()) return this.compareUnions(partsOf(real), partsOf(documented), where)
    if ((real.flags & ts.TypeFlags.TypeParameter) !== 0 && (documented.flags & ts.TypeFlags.TypeParameter) !== 0 && real.symbol.name === documented.symbol.name) return undefined
    if (real.isLiteral() && documented.isLiteral() && real.value === documented.value) return undefined
    const structured = [real, documented].map((type) => isObject(type) || type.isIntersection())
    if (!structured[0] || !structured[1]) return checker.typeToString(real) === checker.typeToString(documented) ? undefined : this.differ(where, `代码里是 ${checker.typeToString(real)},文档里是 ${checker.typeToString(documented)}`)
    const elements = [real, documented].map((type) => this.elementOf(type))
    if (elements[0] !== null || elements[1] !== null) {
      if (elements[0] === null || elements[1] === null) return this.differ(where, '只有一边是数组')
      this.compare(elements[0], elements[1], `${where}[]`, null)
      return undefined
    }
    if (real.symbol !== undefined && real.symbol === documented.symbol && (real.symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class)) !== 0) {
      const args = [real, documented].map((type) => checker.getTypeArguments(type))
      args[0].forEach((arg, at) => { this.compare(arg, args[1][at], `${where}<${at}>`, null) })
      return undefined
    }
    this.compareMembers(real, documented, where, owner)
    this.compareCalls(real.getCallSignatures(), documented.getCallSignatures(), where)
    const indexes = [real, documented].map((type) => checker.getIndexInfosOfType(type))
    if (indexes[0].length !== indexes[1].length) return this.differ(where, '任意键那一格对不上')
    indexes[0].forEach((info, at) => { this.compare(info.type, indexes[1][at].type, `${where}[key]`, null) })
    return undefined
  }

  elementOf(type) {
    if (this.checker.isArrayType(type)) return this.checker.getTypeArguments(type)[0]
    return type.isIntersection() ? type.types.map((member) => this.elementOf(member)).find((element) => element !== null) ?? null : null
  }

  compareMembers(real, documented, where, owner) {
    const [members, written] = [real, documented].map((type) => new Map(type.getProperties().filter((prop) => !isBrand(prop)).map((prop) => [prop.name, prop])))
    const name = owner ?? real.symbol?.name ?? ''
    for (const [key, prop] of members) {
      const at = `${where}.${key}`
      const other = written.get(key)
      if (Object.hasOwn(this.notPublic, `${name}.${key}`)) {
        if (other !== undefined) this.differ(at, '在「先不公开」里,文档却写了')
        continue
      }
      if (other === undefined) { this.differ(at, '代码里有,文档里没有'); continue }
      const optional = [prop, other].map((one) => (one.flags & ts.SymbolFlags.Optional) !== 0)
      if (optional[0] !== optional[1]) this.differ(at, optional[0] ? '代码里可以不给,文档写成一定要给' : '代码里一定要给,文档写成可以不给')
      this.compare(this.checker.getTypeOfSymbol(prop), this.checker.getTypeOfSymbol(other), at, null)
    }
    for (const key of written.keys()) if (!members.has(key)) this.differ(`${where}.${key}`, '文档里有,代码里没有')
  }

  compareCalls(real, documented, where) {
    if (real.length !== documented.length) return this.differ(where, '能叫的方式个数不同')
    real.forEach((signature, at) => {
      const params = [signature, documented[at]].map((one) => one.getParameters())
      if (params[0].length !== params[1].length) { this.differ(`${where}()`, `代码里收 ${params[0].length} 样,文档里收 ${params[1].length} 样`); return }
      params[0].forEach((param, index) => {
        const other = params[1][index]
        const optional = [param, other].map((one) => this.checker.isOptionalParameter(one.valueDeclaration))
        if (param.name !== other.name || optional[0] !== optional[1]) this.differ(`${where}(${param.name})`, `文档里是 ${other.name}${optional[1] ? '?' : ''}`)
        this.compare(this.checker.getTypeOfSymbol(param), this.checker.getTypeOfSymbol(other), `${where}(${param.name})`, null)
      })
      this.compare(signature.getReturnType(), documented[at].getReturnType(), `${where}()`, null)
    })
    return undefined
  }

  compareUnions(real, documented, where) {
    const left = [...documented]
    const unmatched = []
    for (const part of real) {
      const at = left.findIndex((candidate) => this.quietlySame(part, candidate))
      if (at < 0) unmatched.push(part)
      else left.splice(at, 1)
    }
    if (unmatched.length === 1 && left.length === 1) { this.compare(unmatched[0], left[0], where, null); return }
    for (const part of unmatched) this.differ(where, `文档少了一种:${this.checker.typeToString(part).slice(0, 120)}`)
    for (const part of left) this.differ(where, `文档多了一种:${this.checker.typeToString(part).slice(0, 120)}`)
  }

  quietlySame(a, b) {
    const kept = this.found
    this.found = []
    const equal = this.compare(a, b, '', null)
    this.found = kept
    return equal
  }
}

const partsOf = (type) => (type.isUnion() ? type.types : [type])
