/** The host's design-mode placeholder for the engine version; it is not an engine anyone installed. */
const PLACEHOLDER_ENGINE = /^nostroma-engine 0\.1\.0$/;
/** The engine version the app shows: the installed engine's once the host has read it; until then nothing (never the placeholder). */
export function shownEngineVersion(native: { available?: boolean; installed?: { engine?: { version?: string | null } | null } | null } | null | undefined, storeVersion: string | undefined): string | undefined {
  if (native?.available) return native.installed?.engine?.version ?? undefined;
  return storeVersion && !PLACEHOLDER_ENGINE.test(storeVersion) ? storeVersion : undefined;
}

/** Engine version choices for a GGUF model's settings. The same version is listed only once when it is both the retained previous version and the model's pin; the surviving option keeps the pin's value. */
export function engineVersionOptions(choices: { newest?: string | null; previous?: string | null; pinned?: string | null } | null | undefined): { value: string; label: string }[] {
  const options = [{ value: '', label: `Newest (automatic)${choices?.newest ? ` — ${choices.newest}` : ''}` }];
  if (choices?.previous) options.push({ value: choices.previous, label: `${choices.previous} (previous version)` });
  if (choices?.pinned && choices.pinned !== choices.previous) options.push({ value: choices.pinned, label: `${choices.pinned} (pinned)` });
  return options;
}

