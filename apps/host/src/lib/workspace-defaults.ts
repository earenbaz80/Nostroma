import type { ChatMode, RemoteModelSelection, Session, Workspace, WorkspaceDefaults } from './types';

/** The Project settings dialog's form: the model (null for the model the app has loaded), the mode and the tools choice. */
export interface ProjectSettingsForm { model: RemoteModelSelection | null; mode: ChatMode; useTools: boolean }

/**
 * What the dialog saves. Nothing chosen is sent as nothing, so a project that never used the dialog keeps behaving as
 * before. The tools choice is left out with an API model: connected tools run with the local model, so it could not
 * apply there.
 */
export function projectDefaults(form: ProjectSettingsForm): WorkspaceDefaults | null {
  const defaults: WorkspaceDefaults = {
    ...(form.model ? { model: form.model } : {}),
    ...(form.mode !== 'manual' ? { mode: form.mode } : {}),
    ...(form.useTools && !form.model ? { useTools: true } : {}),
  };
  return Object.keys(defaults).length ? defaults : null;
}

/**
 * What a chat opened in this project starts with (roadmap 16): the model, the mode and the tools the project names.
 * Only a new chat is seeded; a chat that already chose something keeps its own choice, because preferences are
 * patched after this. A project with nothing chosen returns nothing, so its chats are created exactly as before.
 * A saved model whose connection or model was removed since is dropped, so the chat does not start pointing at
 * something that is gone; the rest of the project's choices still apply.
 */
export function workspaceStart(
  workspace: Workspace | undefined,
  connections?: ReadonlyArray<{ id: string; models: ReadonlyArray<{ id: string }> }>,
): {
  preferences?: NonNullable<Session['preferences']>;
  remoteModel?: RemoteModelSelection;
} {
  const defaults = workspace?.defaults;
  if (!defaults) return {};
  const model = defaults.model && stillConnected(defaults.model, connections) ? defaults.model : undefined;
  const preferences: NonNullable<Session['preferences']> = {};
  if (defaults.mode) preferences.mode = defaults.mode;
  if (defaults.useTools !== undefined) preferences.useTools = defaults.useTools;
  if (model) preferences.remoteModel = model;
  if (!Object.keys(preferences).length) return {};
  return { preferences, ...(model ? { remoteModel: model } : {}) };
}

/** Without the provider list (not loaded yet) the choice is kept: the app has nothing to check it against. */
function stillConnected(model: RemoteModelSelection, connections: ReadonlyArray<{ id: string; models: ReadonlyArray<{ id: string }> }> | undefined) {
  if (!connections) return true;
  return connections.some(c => c.id === model.connectionId && c.models.some(m => m.id === model.modelId));
}
