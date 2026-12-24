/**
 * Prompt state, the `vision_prompt` tool, and the `read_image` post-execute hook.
 * Kept free of DSH package imports so the logic is unit-testable with plain Node.
 */

import { describeImage } from './vision.js'

export function agentKey(agent) {
  return agent?.id === undefined ? '' : String(agent.id)
}

/** Pending custom prompt per session, consumed by the next read_image call. */
export function createPromptState() {
  const pending = new Map()
  return {
    set(key, prompt) { pending.set(key, prompt) },
    peek(key) { return pending.get(key) },
    take(key) {
      const prompt = pending.get(key)
      if (prompt !== undefined) pending.delete(key)
      return prompt
    },
    get size() { return pending.size },
  }
}

export function createVisionPromptTool(state) {
  return {
    name: 'vision_prompt',
    description: 'Set the prompt for the NEXT read_image call in this session. Call this before read_image: the text replaces the gateway\'s default image-analysis prompt and is sent verbatim to a vision-capable model with that one image. One prompt is consumed per read_image call; without it, read_image keeps its normal image analysis.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        prompt: {
          type: 'string',
          description: 'Instruction for the vision model about what to read, measure or describe from the next image. Can be as specific as needed.',
        },
      },
      required: ['prompt'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', description: 'Whether a prompt was stored.' } },
        required: ['ok'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value?.ok === true ? 'Custom vision prompt stored for the next read_image call.' : 'Custom vision prompt was not stored.' }]
      },
    },
    async execute(args, exec) {
      const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (prompt === '') throw new Error('vision_prompt requires a non-empty prompt')
      state.set(agentKey(exec?.agent), prompt)
      return { ok: true }
    },
  }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Wrap the `tools/post-execute` waterfall for read_image.
 * With a pending prompt for the call's session, the image is replaced by a
 * text description produced with that prompt; otherwise the result is untouched.
 */
export function createPostExecuteHandler({ ctx, settings, state, describe = describeImage }) {
  return async function postExecute(exec, result, next) {
    const decision = await next()
    if (exec?.name !== 'read_image' || result?.isError === true) return decision
    if (decision.kind !== 'accept') return decision

    const key = agentKey(exec.agent)
    const prompt = state.peek(key)
    if (prompt === undefined) return decision

    const content = decision.content ?? result.content
    const image = Array.isArray(content) ? content.find(block => block?.type === 'image') : undefined
    if (image === undefined) return decision

    const attachments = ctx.get('attachments')
    if (attachments === undefined) return decision
    state.take(key)

    let stored
    try {
      stored = await attachments.readImage(image.attachment, exec.signal)
    } catch (error) {
      return blockError(`Custom vision analysis could not read the image: ${errorText(error)}`)
    }

    const cfg = settings()
    let apiKey = ''
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      try { apiKey = (await credentials.resolve(cfg.apiKeyEnv))?.value ?? '' } catch { /* reported below */ }
    }
    if (!apiKey) apiKey = process.env[cfg.apiKeyEnv] ?? ''
    if (!apiKey) {
      return blockError(`Custom vision analysis failed: the credential reference "${cfg.apiKeyEnv}" is not set in the DSH credential store.`)
    }

    try {
      const text = await describe({
        baseURL: cfg.baseURL,
        apiKey,
        model: cfg.model,
        prompt,
        bytes: stored.data,
        mediaType: stored.ref.mediaType,
        maxTokens: cfg.maxTokens,
        timeoutMs: cfg.timeoutMs,
        signal: exec.signal,
      })
      return {
        ...decision,
        content: content.map(block => (block === image ? { type: 'text', text: `[Custom image analysis]: ${text}` } : block)),
      }
    } catch (error) {
      return blockError(`Custom vision analysis failed: ${errorText(error)}. Call read_image again without setting a prompt to use the default image path.`)
    }
  }
}

function blockError(text) {
  return { kind: 'block', feedback: [{ type: 'text', text }] }
}
