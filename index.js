/**
 * dsh-vision-prompt — a DeepSeek Harness host plugin.
 *
 * Adds `vision_prompt` so the agent can write the prompt for the next
 * read_image call; an exclusive `tools/post-execute` wrapper replaces that
 * read_image result's image with a text answer from a vision-capable model
 * using the custom prompt (no gateway Vision Bridge prompt involved).
 */

import z from '@deepseek-ai/schemastery'
import { DEFAULTS, readConfig } from './lib/config.js'
import { createPromptState, createVisionPromptTool, createPostExecuteHandler } from './lib/plugin.js'

export const name = 'dsh-vision-prompt'

export const inject = ['tools']

export const Config = z.object({
  baseURL: z.string().default(DEFAULTS.baseURL),
  apiKeyEnv: z.string().role('credential-ref').default(DEFAULTS.apiKeyEnv),
  model: z.string().default(DEFAULTS.model),
  maxTokens: z.number().step(1).min(1).default(DEFAULTS.maxTokens),
  timeoutMs: z.number().step(1).min(1).default(DEFAULTS.timeoutMs),
})

export function apply(ctx, config) {
  const state = createPromptState()
  ctx.effect(() => ctx.tools.register(createVisionPromptTool(state)), 'dsh-vision-prompt: vision_prompt tool')
  ctx.on('tools/post-execute', createPostExecuteHandler({
    ctx,
    settings: () => readConfig(config),
    state,
  }))
}
