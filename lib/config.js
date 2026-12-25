/**
 * Defaults and config normalization for dsh-vision-prompt.
 * Config values may arrive plain or as Schemastery Volatile wrappers.
 */

export const DEFAULTS = Object.freeze({
  baseURL: 'https://omni.this0user.tr/v1',
  apiKeyEnv: 'OMNI_SERVER_API_KEY',
  model: 'cmd/deepseek/deepseek-v4-flash-vision-exp-high',
  maxTokens: 131_072,
  timeoutMs: 900_000,
})

function unwrap(ref, fallback) {
  const value = ref && typeof ref === 'object' && typeof ref.get === 'function' ? ref.get() : ref
  return value === undefined || value === null ? fallback : value
}

function positiveInt(ref, fallback) {
  const n = Number(unwrap(ref, fallback))
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function readConfig(config) {
  const c = config ?? {}
  return {
    baseURL: String(unwrap(c.baseURL, DEFAULTS.baseURL)).replace(/\/+$/, ''),
    apiKeyEnv: String(unwrap(c.apiKeyEnv, DEFAULTS.apiKeyEnv)),
    model: String(unwrap(c.model, DEFAULTS.model)),
    maxTokens: positiveInt(c.maxTokens, DEFAULTS.maxTokens),
    timeoutMs: positiveInt(c.timeoutMs, DEFAULTS.timeoutMs),
  }
}
