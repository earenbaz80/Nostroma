/**
 * Secret-free text shared by the own loop and the agent bridge: remove any occurrence of a secret value and any
 * launch token from text bound for a log, a card or a pending reason. Kept outside the Harness runtime module so the
 * own loop imports nothing from it.
 */
import { redactSecretPatterns } from './secret-paths.mjs';

export function redact(text, secrets) {
  let out = String(text);
  for (const s of secrets) if (typeof s === 'string' && s.length >= 6) out = out.split(s).join('[redacted]');
  out = out.replace(/token=[A-Za-z0-9_-]+/g, 'token=[redacted]');
  return redactSecretPatterns(out);
}
