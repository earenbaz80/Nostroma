import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { EXAMPLE_PROMPT, prepareFirstRun } from './first-run.mjs';

const MISSING = 'The coding assistant isn’t installed on this computer yet. Reinstall Nostroma with the installer for this computer, then try again.';
const NO_LOCAL = 'No local model is ready for the first run. Load a model in Settings → Models, then try again. The first run does not use an API model.';

/**
 * Make the one small example folder and name a chat for it. The turn itself runs
 * through the ordinary chat flow: /api/chat/folder, /api/chat/stream and its own
 * approval card (/api/chat/approval), so there is no first-run state to keep.
 */
export function prepareFirstRunRoute({ dataDir, agent }) {
  const status = agent.status();
  if (status.state === 'unavailable') return { status: 409, body: { error: MISSING } };
  if (!status.routes.some(route => route.kind === 'local')) return { status: 409, body: { error: NO_LOCAL } };
  const prepared = prepareFirstRun(join(dataDir, 'agent', 'first-run'));
  return { status: 200, body: { sessionId: `first-run-${randomUUID()}`, prompt: EXAMPLE_PROMPT, ...prepared } };
}
