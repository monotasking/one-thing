const TYPE_HEADING = /^## ([A-Za-z]\w*)$/
const TEXT_HEADING = /^# (.+)$/
const FIELD = /^- `([^`]+)`: (.+)$/
const PLAIN = /^- plain: (.+)$/

export class ApiNotes {
  constructor(source) {
    this.types = new Map()
    this.texts = new Map()
    this.problems = []
    let type = null
    let text = null
    for (const [at, line] of source.split('\n').entries()) {
      const typeHeading = TYPE_HEADING.exec(line)
      const textHeading = TEXT_HEADING.exec(line)
      if (typeHeading !== null) {
        if (this.types.has(typeHeading[1])) this.problems.push(`说明里 ${typeHeading[1]} 写了两节`)
        type = { note: null, fields: new Map(), plain: new Set() }
        text = null
        this.types.set(typeHeading[1], type)
      } else if (textHeading !== null) {
        type = null
        text = []
        this.texts.set(textHeading[1], text)
      } else if (text !== null) text.push(line)
      else if (line.trim() !== '' && (type === null || !this.take(type, line))) this.problems.push(`说明第 ${at + 1} 行看不懂:${line}`)
    }
  }

  take(type, line) {
    const field = FIELD.exec(line)
    const plain = PLAIN.exec(line)
    if (field !== null) {
      if (type.fields.has(field[1])) this.problems.push(`说明里 ${field[1]} 写了两遍:${line}`)
      type.fields.set(field[1], field[2])
    } else if (plain !== null) for (const key of plain[1].split(', ')) type.plain.add(key)
    else if (!line.startsWith('-') && type.note === null) type.note = line
    else return false
    return true
  }

  typeNote(type) {
    return this.types.get(type)?.note ?? null
  }

  fieldNote(type, key) {
    return this.types.get(type)?.fields.get(key) ?? null
  }

  textOf(name) {
    return this.texts.get(name)?.join('\n').trim() ?? null
  }

  plainCount() {
    return [...this.types.values()].reduce((sum, { plain }) => sum + plain.size, 0)
  }

  against(fields, texts) {
    const problems = [...this.problems]
    const known = new Map()
    for (const { type, key } of fields) known.set(type, (known.get(type) ?? new Set()).add(key))
    for (const [type, keys] of known) {
      const said = this.types.get(type)
      const missing = [...keys].filter((key) => !said?.fields.has(key) && !said?.plain.has(key))
      if (missing.length > 0) problems.push(`${type} 有 ${missing.length} 格没说明:${missing.join('、')}`)
    }
    for (const [type, { note, fields: written, plain }] of this.types) {
      const keys = known.get(type)
      if (keys === undefined && (note === null || written.size + plain.size > 0)) problems.push(`说明里的 ${type} 在接口里没有了`)
      for (const key of [...written.keys(), ...plain]) if (keys !== undefined && !keys.has(key)) problems.push(`说明里的 ${type}.${key} 在接口里没有了`)
      for (const key of plain) if (written.has(key)) problems.push(`${type}.${key} 既有说明又列为看名字就懂`)
    }
    for (const name of texts) if (!this.textOf(name)) problems.push(`说明里缺「# ${name}」这一节`)
    for (const name of this.texts.keys()) if (!texts.includes(name)) problems.push(`说明里的「# ${name}」没有对应的块或时机`)
    return problems
  }
}
