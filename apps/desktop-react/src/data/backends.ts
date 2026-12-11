import { backendKind } from '../platform/backend-kind'


export interface BackendChoices<T> {
  readonly legacy: () => T
  readonly next: () => T
}

export interface NextOnlyChoice<T> {
  readonly legacy?: undefined
  readonly next: () => T
}

const built = new WeakMap<() => unknown, unknown>()

function build<T>(factory: () => T): T {
  if (built.has(factory)) return built.get(factory) as T
  const instance = factory()
  built.set(factory, instance)
  return instance
}

export function chooseBackend<T>(choices: BackendChoices<T>): T
export function chooseBackend<T>(choices: NextOnlyChoice<T>): T | undefined
export function chooseBackend<T>(choices: BackendChoices<T> | NextOnlyChoice<T>): T | undefined {
  const factory = backendKind() === 'next' ? choices.next : choices.legacy
  return factory ? build(factory) : undefined
}
