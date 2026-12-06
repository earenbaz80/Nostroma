# Providers: where the list comes from

Settings → Models offers almost three hundred API providers. This page says where that list comes from, how to rebuild
it, and which services cannot be on it.

## The list is three lists, once

The picker reads one list, `PROVIDER_CATALOG` (`apps/host/server/model-providers.mjs`), built when the host starts:

| List | Size | What it holds |
| --- | --- | --- |
| `CURATED_PROVIDERS` | 20 | The providers an install is most likely to want first, written by hand with the protocol each speaks: OpenAI Responses, Anthropic Messages or OpenAI Chat Completions. |
| `LOCAL_PROVIDERS` | 2 | Ollama and vLLM on this computer. Nothing answers there until you start one. |
| `MODELS_DEV_PROVIDERS` | 275 | Generated from models.dev, the catalog opencode reads, filtered to the ones this host can call. |

They are added once: a generated provider whose id or address is already in the other lists is dropped. 20 + 2 + 275 =
297 entries, minus 7 repeats = **290 providers**.

> **Measured on:** the 2026-12-01 snapshot of `https://models.dev/api.json` (324 providers), and
> `PROVIDER_CATALOG.length` with `MODELS_DEV_PROVIDERS.length` in `apps/host`.

## What models.dev gives, and what is kept

The generator keeps a provider when its API package is `@ai-sdk/openai-compatible` and its address is one fixed
`https` address, without a `${…}` your account fills in (Cloudflare, Databricks and Snowflake build theirs from a
variable). That is what a preset here needs: one address and one API key. The host speaks the OpenAI chat and Responses
protocols and the Anthropic Messages protocol; a provider that needs an SDK of its own, or several values, cannot be
called from this screen.

## Where the key comes from

The snapshot names a page for each provider (`doc`): its API or model list. The editor shows it under the picker of the
chosen provider, so nobody has to hunt for where the key comes from (for OpenAI, `platform.openai.com`). It is the
address models.dev wrote, never one this repository makes up: **283 of the 290** providers have one, and the other 7 show
no link at all (Fireworks, the two Qwen workspaces, Together AI, Vercel AI Gateway, Ollama and vLLM).

> **Measured on:** the 2026-12-01 snapshot of `https://models.dev/api.json`, with `MODELS_DEV_DOCS` (324 pages) and
> `PROVIDER_CATALOG.filter(p => !p.doc).length` (7 providers) in `apps/host`.

models.dev adds providers over time. From the repository root:

```sh
python apps/host/scripts/make-provider-catalog.py
```

It asks `https://models.dev/api.json` (models.dev answers 403 to a request without a name) and writes
`apps/host/server/provider-catalog.mjs` with the day it ran. Give it a saved copy with
`python apps/host/scripts/make-provider-catalog.py api.json` to work offline. It sorts providers by name, keeps the
first name at an address (a plan next to its gateway is one API) and prints how many it wrote. Do not edit the
generated file by hand: the next run replaces it. Then check it:

```sh
cd apps/host
node --test tests/provider-catalog.test.mjs
npm run typecheck
```

The test fails when two providers share an id or an address, when the catalog drops under 250 providers, or when an
address is not a base URL the editor takes.

## Which services cannot be presets

Five known services ask for something other than one API key:

| Service | What it asks for (same snapshot) | API package |
| --- | --- | --- |
| Amazon Bedrock | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, a region and a SigV4 signature | `@ai-sdk/amazon-bedrock` |
| Google Vertex | `GOOGLE_VERTEX_PROJECT`, `GOOGLE_VERTEX_LOCATION` and a service-account file (`GOOGLE_APPLICATION_CREDENTIALS`) | `@ai-sdk/google-vertex` |
| GitHub Copilot | `COPILOT_GITHUB_TOKEN`: a GitHub sign-in token, not an API key | `@ai-sdk/openai-compatible` |
| Azure | `AZURE_RESOURCE_NAME` and `AZURE_API_KEY`: your own resource's address | `@ai-sdk/azure` |
| ChatGPT | Not in the snapshot at all (`chatgpt` is absent): its sign-in is an account, not a key | — |

The first, second and fourth are dropped by the rules above; Copilot passes them, so the script leaves it out by name
(`SIGN_IN_ONLY`). They cannot be added from this screen today, neither by picking a provider nor by typing an address:
the host signs each request with one key in a header, and these need another signature or several values. OpenAI is a
preset and does take an API key; the ChatGPT account sign-in is a different thing.

## For a developer

- The rule is `usable()` and the merge is `PROVIDER_CATALOG`, in `apps/host/scripts/make-provider-catalog.py` and
  `apps/host/server/model-providers.mjs`; the pages are `MODELS_DEV_DOCS`.
- The screen searches this list by name, id and address, and links `preset.doc` under the picker, showing its host
  (`pageName()` in `apps/host/src/components/SettingsModels.tsx`).
- models.dev is a third-party catalog (opencode reads it too). The list is a snapshot, so a provider can change its
  address or its sign-in after it is written.
