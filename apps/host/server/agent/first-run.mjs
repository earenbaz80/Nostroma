/**
 * The smallest first run that shows the agent working.
 *
 * It creates one folder with one file, asks the agent for one change in that
 * folder, and returns the file before and after. It is not a benchmark and it
 * proves nothing about model quality: it only shows whether the coding
 * assistant can reach a file at all.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export const EXAMPLE_FILE = 'hello.txt';
export const EXAMPLE_BEFORE = 'Nothing has changed yet.';
export const EXAMPLE_PROMPT = `Work only inside this folder. Open hello.txt with the edit tool and change the line "Nothing has changed yet." to exactly "The agent changed this file." Do not run commands, do not touch any other file, and do not ask a question. When the file is changed, answer with one short sentence.`;

/** Start from the same small folder every time, so a second try is not a different example. */
export function prepareFirstRun(root) {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const before = `${EXAMPLE_BEFORE}\n`;
  writeFileSync(join(root, EXAMPLE_FILE), before);
  return { folder: root, before };
}
