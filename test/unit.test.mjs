import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readConfig, DEFAULTS } from '../lib/config.js'
import { describeImage, buildVisionRequest } from '../lib/vision.js'
import { createPromptState, createVisionPromptTool, createPostExecuteHandler } from '../lib/plugin.js'

test('readConfig fills defaults and unwraps volatile values', () => {
  const cfg = readConfig({ baseURL: { get: () => 'http://x/v1/' }, maxTokens: 0 })
  assert.equal(cfg.baseURL, 'http://x/v1')
  assert.equal(cfg.apiKeyEnv, DEFAULTS.apiKeyEnv)
  assert.equal(cfg.model, DEFAULTS.model)
  assert.equal(cfg.maxTokens, DEFAULTS.maxTokens)
})

test('buildVisionRequest puts the prompt verbatim and the image as data URL', () => {
  const body = buildVisionRequest({ model: 'm', prompt: 'Read all values', imageBase64: 'AAA=', mediaType: 'image/png', maxTokens: 10 })
  assert.equal(body.messages[0].content[0].text, 'Read all values')
  assert.equal(body.messages[0].content[1].image_url.url, 'data:image/png;base64,AAA=')
  assert.equal(body.stream, false)
})

test('describeImage sends the request and returns the text', async () => {
  const seen = { body: null, auth: null, path: null }
  const server = http.createServer((req, res) => {
    seen.auth = req.headers.authorization
    seen.path = req.url
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      seen.body = JSON.parse(Buffer.concat(chunks).toString())
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'answer text' } }] }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = server.address().port
    const text = await describeImage({
      baseURL: `http://127.0.0.1:${port}/v1`,
      apiKey: 'test-key',
      model: 'vision-model',
      prompt: 'find text',
      bytes: new Uint8Array([1, 2, 3]),
      mediaType: 'image/png',
      maxTokens: 20,
      timeoutMs: 5000,
    })
    assert.equal(text, 'answer text')
    assert.equal(seen.path, '/v1/chat/completions')
    assert.equal(seen.auth, 'Bearer test-key')
    assert.equal(seen.body.model, 'vision-model')
    assert.equal(seen.body.messages[0].content[0].text, 'find text')
    assert.match(seen.body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/)
  } finally {
    server.close()
  }
})

test('describeImage reports an HTTP failure with its detail', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end('{"error":"bad key"}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    await assert.rejects(
      describeImage({
        baseURL: `http://127.0.0.1:${server.address().port}/v1`,
        apiKey: 'k', model: 'm', prompt: 'p', bytes: new Uint8Array([1]), mediaType: 'image/png',
        maxTokens: 20, timeoutMs: 5000,
      }),
      /HTTP 401/,
    )
  } finally {
    server.close()
  }
})

test('vision_prompt stores a trimmed prompt for the call session', async () => {
  const state = createPromptState()
  const tool = createVisionPromptTool(state)
  const value = await tool.execute({ prompt: '  list every label  ' }, { agent: { id: 's1' } })
  assert.deepEqual(value, { ok: true })
  assert.equal(state.peek('s1'), 'list every label')
  await assert.rejects(tool.execute({ prompt: '   ' }, { agent: { id: 's1' } }), /non-empty/)
})

test('post-execute replaces the image with the custom description and consumes the prompt', async () => {
  const state = createPromptState()
  state.set('s1', 'describe the schematic')
  const calls = []
  const ctx = {
    get(name) {
      if (name === 'attachments') {
        return { readImage: async () => ({ data: new Uint8Array([9, 8]), ref: { mediaType: 'image/png' } }) }
      }
      if (name === 'credentials') return { resolve: async ref => ({ value: ref === 'KEY' ? 'secret' : '' }) }
      return undefined
    },
  }
  const handler = createPostExecuteHandler({
    ctx,
    state,
    settings: () => ({ baseURL: 'http://x/v1', apiKeyEnv: 'KEY', model: 'vision', maxTokens: 100, timeoutMs: 5000 }),
    describe: async input => { calls.push(input); return 'schematic answer' },
  })
  const image = { type: 'image', attachment: { mediaType: 'image/png' } }
  const result = { isError: false, content: [{ type: 'text', text: '<path>x</path>' }, image] }
  const decision = await handler({ name: 'read_image', agent: { id: 's1' }, signal: undefined }, result, async () => ({ kind: 'accept' }))
  assert.equal(decision.kind, 'accept')
  assert.deepEqual(decision.content, [
    { type: 'text', text: '<path>x</path>' },
    { type: 'text', text: '[Custom image analysis]: schematic answer' },
  ])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].prompt, 'describe the schematic')
  assert.equal(calls[0].apiKey, 'secret')
  assert.equal(state.size, 0)
})

test('post-execute falls back to the environment when no credentials service is mounted', async () => {
  const state = createPromptState()
  state.set('s1', 'env prompt')
  process.env.VISION_TEST_KEY = 'from-env'
  try {
    let used = ''
    const ctx = {
      get(name) {
        if (name === 'attachments') return { readImage: async () => ({ data: new Uint8Array([1]), ref: { mediaType: 'image/png' } }) }
        return undefined
      },
    }
    const handler = createPostExecuteHandler({
      ctx, state,
      settings: () => readConfig({ apiKeyEnv: 'VISION_TEST_KEY' }),
      describe: async input => { used = input.apiKey; return 'ok' },
    })
    const decision = await handler({ name: 'read_image', agent: { id: 's1' } }, { isError: false, content: [{ type: 'image', attachment: {} }] }, async () => ({ kind: 'accept' }))
    assert.equal(decision.kind, 'accept')
    assert.equal(used, 'from-env')
  } finally {
    delete process.env.VISION_TEST_KEY
  }
})

test('post-execute leaves read_image alone without a pending prompt', async () => {
  const state = createPromptState()
  let described = 0
  const handler = createPostExecuteHandler({
    ctx: { get: () => undefined },
    state,
    settings: () => readConfig({}),
    describe: async () => { described++ },
  })
  const image = { type: 'image', attachment: {} }
  const result = { isError: false, content: [image] }
  const decision = await handler({ name: 'read_image', agent: { id: 's1' } }, result, async () => ({ kind: 'accept' }))
  assert.equal(decision.kind, 'accept')
  assert.equal(decision.content, undefined)
  assert.equal(described, 0)
})

test('post-execute blocks with feedback when the vision call fails, and clears the prompt', async () => {
  const state = createPromptState()
  state.set('s1', 'prompt')
  const ctx = {
    get(name) {
      if (name === 'attachments') return { readImage: async () => ({ data: new Uint8Array([1]), ref: { mediaType: 'image/png' } }) }
      if (name === 'credentials') return { resolve: async () => ({ value: 'k' }) }
    },
  }
  const handler = createPostExecuteHandler({
    ctx, state,
    settings: () => readConfig({}),
    describe: async () => { throw new Error('boom') },
  })
  const result = { isError: false, content: [{ type: 'image', attachment: {} }] }
  const decision = await handler({ name: 'read_image', agent: { id: 's1' } }, result, async () => ({ kind: 'accept' }))
  assert.equal(decision.kind, 'block')
  assert.match(decision.feedback[0].text, /boom/)
  assert.equal(state.size, 0)
})

test('post-execute ignores other tools', async () => {
  const state = createPromptState()
  state.set('s1', 'prompt')
  const handler = createPostExecuteHandler({ ctx: { get: () => undefined }, state, settings: () => readConfig({}), describe: async () => { throw new Error('should not run') } })
  const decision = await handler({ name: 'read', agent: { id: 's1' } }, { isError: false, content: [] }, async () => ({ kind: 'accept' }))
  assert.equal(decision.kind, 'accept')
  assert.equal(state.peek('s1'), 'prompt')
})
