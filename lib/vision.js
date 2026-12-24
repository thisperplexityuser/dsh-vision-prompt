/**
 * Direct call to a vision-capable OmniRoute model.
 *
 * With a vision-capable target model OmniRoute passes the image and the
 * prompt through unchanged; the gateway's Vision Bridge prompt is not used.
 */

function messageText(content) {
  if (Array.isArray(content)) {
    return content.map(part => typeof part === 'string' ? part : (part?.text ?? '')).join('')
  }
  return content
}

export function buildVisionRequest({ model, prompt, imageBase64, mediaType, maxTokens }) {
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${mediaType};base64,${imageBase64}`, detail: 'high' } },
        ],
      },
    ],
    max_tokens: maxTokens,
    stream: false,
  }
}

function requestSignal(signal, timeoutMs) {
  const signals = [signal, timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined].filter(Boolean)
  if (signals.length === 0) return undefined
  return signals.length === 1 ? signals[0] : AbortSignal.any(signals)
}

/**
 * Ask a vision model to answer `prompt` about one image.
 * @returns {Promise<string>} the model's final text.
 */
export async function describeImage({
  baseURL, apiKey, model, prompt, bytes, mediaType, maxTokens, timeoutMs, signal,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) throw new Error('no API key is available for the vision request')
  if (!bytes || bytes.length === 0) throw new Error('image has no bytes')
  const imageBase64 = Buffer.from(bytes).toString('base64')
  const body = JSON.stringify(buildVisionRequest({ model, prompt, imageBase64, mediaType, maxTokens }))
  const response = await fetchImpl(`${baseURL}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body,
    signal: requestSignal(signal, timeoutMs),
  })
  if (!response.ok) {
    let detail = ''
    try { detail = (await response.text()).slice(0, 400) } catch { /* the status is enough */ }
    throw new Error(`vision request failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`)
  }
  let data
  try { data = await response.json() } catch { throw new Error('vision endpoint returned a non-JSON response') }
  const choice = data?.choices?.[0]
  const text = messageText(choice?.message?.content)
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error(`vision model returned no text${choice?.finish_reason ? ` (finish_reason: ${choice.finish_reason})` : ''}`)
  }
  return text.trim()
}
