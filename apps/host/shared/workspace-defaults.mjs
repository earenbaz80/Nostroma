/**
 * A project's saved settings (roadmap 16) as much as they still apply: the model, the mode and the tools a chat
 * opened in the project starts with. Two saved values go stale. A model whose connection or model is gone from the
 * provider list cannot run, so it is dropped. A tools choice saved next to an API model never applies, because
 * connected tools run with the local engine. `changed` says whether anything had to go, so a caller that stores the
 * result knows whether to write it back.
 */
export function cleanDefaults(defaults, connections) {
  if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults)) return { defaults: null, changed: false };
  const model = defaults.model && stillConnected(defaults.model, connections) ? defaults.model : null;
  const mode = defaults.mode || null;
  const useTools = defaults.model ? undefined : defaults.useTools;
  const clean = {};
  if (model) clean.model = model;
  if (mode) clean.mode = mode;
  if (useTools !== undefined) clean.useTools = useTools;
  const changed =
    (defaults.model !== undefined) !== (model !== null) ||
    (defaults.mode !== undefined) !== (mode !== null) ||
    (defaults.useTools !== undefined) !== (useTools !== undefined);
  return { defaults: Object.keys(clean).length ? clean : null, changed };
}

/** Without the provider list (not loaded yet) the choice is kept: there is nothing to check it against. */
function stillConnected(model, connections) {
  if (!connections) return true;
  return connections.some(c => c.id === model.connectionId && c.models.some(m => m.id === model.modelId));
}
