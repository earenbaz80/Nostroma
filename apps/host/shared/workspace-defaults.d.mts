import type { WorkspaceDefaults } from '../src/lib/types';

export function cleanDefaults(
  defaults: WorkspaceDefaults | null | undefined,
  connections?: ReadonlyArray<{ id: string; models: ReadonlyArray<{ id: string }> }>,
): { defaults: WorkspaceDefaults | null; changed: boolean };
