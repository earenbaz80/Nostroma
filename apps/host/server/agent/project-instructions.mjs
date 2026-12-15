/**
 * The project's own instruction files, as Settings -> Tools reports them beside
 * the switch that lets the agent read them: which of AGENTS.md and CLAUDE.md the
 * folder has, how large each one is, and whether the agent reads all of it (the
 * Harness's `agent-instructions` plugin stops at 64 KB).
 *
 * Only the sizes are read here, never the text: the screen needs to say what the
 * agent will read, and the text belongs to the agent's own plugin, which reads it
 * in the folder of the chat's project and nowhere else.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';

/** The files the Harness's `agent-instructions` plugin looks for, in its order. */
export const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];
/** The same cap the profile gives the plugin (`maxBytes` in preset.mjs). */
export const INSTRUCTIONS_MAX_BYTES = 65536;

/**
 * @param {string|null|undefined} folder the project's folder, or nothing when no project is open
 * @returns {{folder: string|null, files: {name: string, bytes: number, clipped: boolean}[]}}
 */
export function projectInstructions(folder) {
  if (typeof folder !== 'string' || !folder.trim()) return { folder: null, files: [] };
  const files = [];
  for (const name of INSTRUCTION_FILES) {
    try {
      const stat = statSync(join(folder, name));
      if (!stat.isFile()) continue;
      files.push({ name, bytes: stat.size, clipped: stat.size > INSTRUCTIONS_MAX_BYTES });
    } catch { /* not there, or not readable: it is not one of the project's instruction files */ }
  }
  return { folder, files };
}
