import type { ThemeRegistrationRaw } from 'shiki/types'

interface CodeInks {
  readonly text: string
  readonly comment: string
  readonly string: string
  readonly number: string
  readonly keyword: string
  readonly callee: string
  readonly property: string
  readonly attribute: string
}

const LIGHT: CodeInks = {
  text: '#1a1a18',
  comment: '#646770',
  string: '#056c13',
  number: '#1750eb',
  keyword: '#0033b3',
  callee: '#00627a',
  property: '#871094',
  attribute: '#174ad4',
}

const DARK: CodeInks = {
  text: '#bcbec4',
  comment: '#9a9ea6',
  string: '#7ab883',
  number: '#2aacb8',
  keyword: '#cf8e6d',
  callee: '#56a8f5',
  property: '#d08fc5',
  attribute: '#b3ae60',
}

function themeOf(name: string, type: 'light' | 'dark', inks: CodeInks): ThemeRegistrationRaw {
  const paint = (foreground: string, scope: string[], fontStyle?: string) => ({ scope, settings: { foreground, ...(fontStyle ? { fontStyle } : {}) } })
  return {
    name,
    type,
    colors: { 'editor.foreground': inks.text },
    settings: [
      { settings: { foreground: inks.text } },
      paint(inks.comment, ['comment', 'punctuation.definition.comment']),
      paint(inks.string, ['string', 'constant.character.escape']),
      paint(inks.number, ['constant.numeric', 'keyword.other.unit', 'constant.other.color']),
      paint(inks.keyword, [
        'keyword',
        'storage',
        'constant.language',
        'variable.language',
        'support.type.primitive',
        'support.type.builtin',
        'entity.name.tag',
        'punctuation.definition.template-expression',
        'keyword.control.at-rule',
      ]),
      paint(inks.text, [
        'keyword.operator',
        'storage.type.function.arrow',
        'punctuation',
        'meta.brace',
        'entity.name.type',
        'entity.name.class',
        'support.class',
        'support.class.component',
        'keyword.operator.type',
      ]),
      paint(inks.string, ['punctuation.definition.string']),
      paint(inks.keyword, ['keyword.operator.new', 'keyword.operator.expression', 'keyword.operator.type.asserts']),
      paint(inks.callee, ['entity.name.function', 'support.function']),
      paint(inks.property, ['meta.object-literal.key', 'variable.object.property', 'support.type.property-name', 'variable.css', 'variable.argument.css']),
      paint(inks.attribute, ['entity.other.attribute-name']),
      paint(inks.keyword, ['markup.heading', 'entity.name.section'], 'bold'),
      paint(inks.string, ['markup.inline.raw', 'markup.fenced_code']),
    ],
  }
}

export const CODE_THEMES = {
  light: themeOf('onething-light', 'light', LIGHT),
  dark: themeOf('onething-dark', 'dark', DARK),
} as const
