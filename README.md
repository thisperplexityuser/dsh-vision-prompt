# dsh-vision-prompt

A DeepSeek Harness host plugin that lets the agent write the prompt for an
image analysis instead of accepting the gateway's fixed vision prompt.

It adds one tool, `vision_prompt`, and hooks the built-in `read_image` tool.
When a prompt has been set for the session, the image is sent by the plugin to
a vision-capable model through OmniRoute with that exact prompt. The model
receives a text description instead of the image, so the gateway's Vision
Bridge prompt is not used for that image. Without a pending prompt,
`read_image` behaves exactly as it did before.

## Install

From a profile:

```sh
dsh plugin --profile <profile> add github:thisperplexityuser/dsh-vision-prompt
```

Or use **Plugins** → **Add plugin** in the Web UI. The bundle patch mounts the
`vision-prompt` row.

## Use

1. Call `vision_prompt` with the instruction you want the vision model to
   follow, for example:

   ```text
   vision_prompt(prompt: "Read every resistor value and every node label in this schematic.")
   ```

2. Call `read_image` as usual, on the same step after `vision_prompt` or in the
   next step. The tool result comes back as
   `[Custom image analysis]: <description>`.

The prompt applies to the next `read_image` in that session and is consumed
once. If you read several images, set a prompt before each one.

If `vision_prompt` is not called first, `read_image` keeps its normal behavior
(the gateway's own image handling).

## Configuration

Defaults live in the plugin config and can be overridden in the profile patch
for the `vision-prompt` row:

| Field | Default | Meaning |
|---|---|---|
| `baseURL` | `https://omni.this0user.tr/v1` | OmniRoute OpenAI-compatible endpoint |
| `apiKeyEnv` | `OMNI_SERVER_API_KEY` | Credential reference in the DSH credential store; a process environment variable of the same name is the fallback |
| `model` | `cmd/deepseek/deepseek-v4-flash-vision-exp-high` | Vision-capable model used for the custom analysis |
| `maxTokens` | `131072` | Output budget for the vision answer (the default reasoning model spends part of it on reasoning; 4096 cut off answers on detailed schematics) |
| `timeoutMs` | `900000` | Request timeout for one image (a detailed high-reasoning answer can take ~100 s) |

The model must be vision-capable on OmniRoute, otherwise the request would go
through OmniRoute's Vision Bridge again with its own prompt instead of the
custom one.

## Limitations

- It hooks only the built-in `read_image` tool. Images attached directly to a
  user message still go through the model route's normal handling.
- The pending prompt is kept in plugin memory for the live session.
- If the vision request fails, that `read_image` call is returned as an error
  with the reason and the pending prompt is cleared; call `read_image` again
  without a prompt to fall back to the default path.
- The session used for the prompt is the agent's session id; a prompt set by a
  subagent applies to that subagent's `read_image` calls only.

## Test

```sh
node --test test/*.test.mjs
```
