import { withSandboxConsole } from '../../shared/sandbox-bridge.mjs';

export { withSandboxConsole };

/**
 * The sandbox's console: the messages the bridge posts, and the reader that
 * tells them apart from anything else the page may post.
 *
 * The bridge itself lives in shared/sandbox-bridge.mjs, because the host injects
 * the same text into the HTML it serves for a followed project; the preview
 * frame has no same-origin right, so neither side can read its console.
 */

export type SandboxLogLevel = 'log' | 'info' | 'warn' | 'error';
export type SandboxLog = { source: 'nostroma-sandbox'; level: SandboxLogLevel; text: string };

export function isSandboxLog(value: unknown): value is SandboxLog {
  if (!value || typeof value !== 'object') return false;
  const log = value as Partial<SandboxLog>;
  return log.source === 'nostroma-sandbox'
    && typeof log.text === 'string'
    && (log.level === 'log' || log.level === 'info' || log.level === 'warn' || log.level === 'error');
}
