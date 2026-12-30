import type { Code, Construct, Effects, Extension, State, TokenizeContext } from 'micromark-util-types'

const FULLWIDTH_PUNCTUATION = /[\u2014\u2018\u2019\u201c\u201d\u2026\u3001-\u3003\u3008-\u3011\u3014-\u301f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/
const OPENING_PAREN = 40
const URL_CONSTRUCTS = new Set(['protocolAutolink', 'wwwAutolink'])

const endsUrl = (code: Code): boolean =>
  code !== null && code > 0 && FULLWIDTH_PUNCTUATION.test(String.fromCodePoint(code))

const asBoundary = (code: Code): Code => (endsUrl(code) ? OPENING_PAREN : code)

const withBoundaryBefore = (context: TokenizeContext): TokenizeContext =>
  Object.create(context, { previous: { get: () => asBoundary(context.previous) } }) as TokenizeContext

type ActualCode = { current: Code }

function withPartials(effects: Effects, actual: ActualCode): Effects {
  const reportActual = (construct: Construct): Construct => ({
    ...construct,
    tokenize(inner, ok, nok) {
      return construct.tokenize.call(
        this,
        withPartials(inner, actual),
        () => ok(actual.current),
        () => nok(actual.current),
      )
    },
  })
  return {
    ...effects,
    attempt: (construct, ok, nok) => effects.attempt(reportActual(construct as Construct), ok, nok),
    check: (construct, ok, nok) => effects.check(reportActual(construct as Construct), ok, nok),
  }
}

function endAtFullwidthPunctuation(construct: Construct): Construct {
  return {
    ...construct,
    previous(code) {
      return construct.previous?.call(this, asBoundary(code)) ?? true
    },
    tokenize(effects, ok, nok) {
      const actual: ActualCode = { current: null }
      const finished = new WeakSet<State>()

      const leaveTo = (state: State): State => () => {
        const next = state(actual.current)
        if (next) finished.add(next)
        return next
      }
      const guard = (state: State): State => (code) => {
        actual.current = code
        const next = state(endsUrl(code) ? null : code)
        return next && !finished.has(next) ? guard(next) : next
      }

      return guard(construct.tokenize.call(withBoundaryBefore(this), withPartials(effects, actual), leaveTo(ok), leaveTo(nok)))
    },
  }
}

const bounded = (construct: Construct): Construct =>
  URL_CONSTRUCTS.has(construct.name ?? '') ? endAtFullwidthPunctuation(construct) : construct

export function withCjkAutolinks(extension: Extension): Extension {
  const text = Object.fromEntries(
    Object.entries(extension.text ?? {}).map(([code, entry]) => [
      code,
      Array.isArray(entry) ? entry.map(bounded) : entry && bounded(entry as Construct),
    ]),
  )
  return { ...extension, text }
}
