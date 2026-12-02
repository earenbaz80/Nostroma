import type { RemoteModelSelection, Session, Workspace } from './types';

/**
 * What a chat opened in this project starts with (roadmap 16): the model, the mode and the tools the project names.
 * Only a new chat is seeded; a chat that already chose something keeps its own choice, because preferences are
 * patched after this. A project with nothing chosen returns nothing, so its chats are created exactly as before.
 */
export function workspaceStart(workspace: Workspace | undefined): {
  preferences?: NonNullable<Session['preferences']>;
  remoteModel?: RemoteModelSelection;
} {
  const defaults = workspace?.defaults;
  if (!defaults) return {};
  const preferences: NonNullable<Session['preferences']> = {};
  if (defaults.mode) preferences.mode = defaults.mode;
  if (defaults.useTools !== undefined) preferences.useTools = defaults.useTools;
  if (defaults.model) preferences.remoteModel = defaults.model;
  if (!Object.keys(preferences).length) return {};
  return { preferences, ...(defaults.model ? { remoteModel: defaults.model } : {}) };
}
