/**
 * Stable provider contract for Nostroma's own agent loop.
 *
 * The loop and the request builders talk to a provider adapter, never to provider-specific
 * fields directly. Adding a connection protocol means adding an adapter here; request shaping,
 * reasoning kwargs, tool-argument repair, output clamping and cost rules stay behind this
 * interface. `providerContract(target)` is the small, frozen description callers may depend on.
 */
import { effortOf, localEfforts } from './profile.mjs';

function localThinkingKwargs(target, thinking = null) {
  const level = effortOf(thinking ?? 'Medium');
  if (!level) return null;
  const efforts = target?.reasoningEfforts && typeof target.reasoningEfforts === 'object'
    ? target.reasoningEfforts
    : localEfforts(target?.supportsMedium);
  if (!Object.hasOwn(efforts, level)) return null;
  if (level === 'off' || efforts[level] === null) return { enable_thinking: false };
  const effort = efforts[level];
  if (typeof effort !== 'string' || !effort) return null;
  return { enable_thinking: true, reasoning_effort: effort };
}

const LOCAL = Object.freeze({
  id: 'nostroma-local',
  kind: 'local',
  local: true,
  remote: false,
  pictureInput: target => target.vision === true,
  thinkingKwargs: localThinkingKwargs,
  requestExtras: (target, { thinking = null } = {}) => {
    const kwargs = localThinkingKwargs(target, thinking);
    return kwargs ? { chat_template_kwargs: kwargs } : {};
  },
  defaultTemperature: () => 0,
  repairsToolArguments: true,
  clampsOutputTokens: true,
  usesPromptTokens: true,
  suggestsSmallSteps: true,
  countsTokens: true,
});

const OPENAI_CHAT = Object.freeze({
  id: 'openai-chat',
  kind: 'api',
  local: false,
  remote: true,
  pictureInput: target => target.vision !== false && target.reads !== false,
  thinkingKwargs: () => null,
  requestExtras: () => ({}),
  defaultTemperature: requested => requested,
  repairsToolArguments: false,
  clampsOutputTokens: false,
  usesPromptTokens: false,
  suggestsSmallSteps: false,
  countsTokens: false,
});

const ANTHROPIC = Object.freeze({
  id: 'anthropic',
  kind: 'api',
  local: false,
  remote: true,
  pictureInput: target => target.vision !== false && target.reads !== false,
  thinkingKwargs: () => null,
  requestExtras: () => ({}),
  defaultTemperature: requested => requested,
  repairsToolArguments: false,
  clampsOutputTokens: false,
  usesPromptTokens: false,
  suggestsSmallSteps: false,
  countsTokens: false,
});

const UNKNOWN = Object.freeze({
  id: 'unknown',
  kind: 'unknown',
  local: false,
  remote: false,
  pictureInput: () => false,
  thinkingKwargs: () => null,
  requestExtras: () => ({}),
  defaultTemperature: requested => requested,
  repairsToolArguments: false,
  clampsOutputTokens: false,
  usesPromptTokens: false,
  suggestsSmallSteps: false,
  countsTokens: false,
});

/** The registered provider adapters by id. */
export const OWN_PROVIDERS = Object.freeze({
  'nostroma-local': LOCAL,
  'openai-chat': OPENAI_CHAT,
  anthropic: ANTHROPIC,
  unknown: UNKNOWN,
});

/** Resolve the adapter for a route target. Unknown or untyped targets get the safe no-op adapter. */
export function providerFor(target) {
  if (!target || typeof target !== 'object') return UNKNOWN;
  const declared = typeof target.provider === 'string' ? target.provider : null;
  if (declared && Object.hasOwn(OWN_PROVIDERS, declared)) return OWN_PROVIDERS[declared];
  if (target.kind === 'local') return LOCAL;
  if (target.protocol === 'anthropic') return ANTHROPIC;
  if (target.kind === 'api' || target.protocol === 'openai-chat') return OPENAI_CHAT;
  return UNKNOWN;
}

/** Frozen public contract of the provider that serves this target. */
export function providerContract(target) {
  const provider = providerFor(target);
  return Object.freeze({
    id: provider.id,
    kind: provider.kind,
    local: provider.local,
    remote: provider.remote,
    capabilities: Object.freeze({
      pictureInput: provider.pictureInput(target),
      thinkingKwargs: provider.id === 'nostroma-local',
      toolArgumentRepair: provider.repairsToolArguments,
      outputClamping: provider.clampsOutputTokens,
      promptTokens: provider.usesPromptTokens,
      smallSteps: provider.suggestsSmallSteps,
      tokenCounting: provider.countsTokens,
    }),
  });
}
