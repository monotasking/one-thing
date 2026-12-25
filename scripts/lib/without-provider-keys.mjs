const PROVIDER_KEY = /_API_KEY$|^HF_TOKEN$|^LM_API_TOKEN$/

export function withoutProviderKeys(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PROVIDER_KEY.test(name)))
}
