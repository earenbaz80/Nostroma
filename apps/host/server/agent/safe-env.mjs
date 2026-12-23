/**
 * Clean child environments shared by the Harness process and the own shell tool.
 *
 * Only allow-listed names that a normal user process needs are kept, ambient credentials are
 * always dropped, and the AppImage environment is removed through external-environment.mjs.
 * `agentEnvironment` keeps the Harness's fixed defaults; `shellEnvironment` gives the own shell
 * only the clean allow-list (plus explicit extra names when a caller really means to pass one).
 */
import { externalEnvironment } from '../external-env.mjs';

/** Environment names that carry ambient credentials and must not reach the agent unless named. */
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)/i;
/** Names the agent and its shell tools need to behave like a normal user process. */
const KEEP = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(\(X86\))?|PROGRAMW6432|COMMONPROGRAMFILES(\(X86\))?|USERNAME|USERDOMAIN|COMPUTERNAME|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|LANG|LC_ALL|TERM|SHELL|USER|LOGNAME|XDG_.*|SYSTEMDRIVE|PSMODULEPATH)$/i;

/** Filtered copy of the host's environment: AppImage-safe, allow-listed, no ambient credentials, plus extra. */
export function cleanEnvironment(base = process.env, extra = {}) {
  const out = {};
  // The shell and tools the assistant runs for the person are the person's own programs: they get the environment the AppImage was
  // started from, never Nostroma's bundled libraries and GTK/GIO settings (external-env.mjs). Outside an AppImage this is `base`.
  for (const [k, v] of Object.entries(externalEnvironment(base))) {
    if (v === undefined || !KEEP.test(k) || SECRET_NAME.test(k)) continue;
    out[k] = v;
  }
  return { ...out, ...extra };
}

/** The environment the agent gets: a filtered copy of the host's, plus exactly the names passed in `extra`. */
export function agentEnvironment(base = process.env, extra = {}) {
  // DSH_PERMISSION_MODE is the composition default for a session no chat mode has touched (a child agent, a
  // seeded session): the strictest sandbox, which matches the Manual preset, never the Harness's wider default.
  return { ...cleanEnvironment(base), DSH_TELEMETRY_DISABLED: '1', DSH_PERMISSION_MODE: 'read-only', NODE_USE_SYSTEM_CA: '1', ...extra };
}

/** The environment the own shell tool gets: only the clean allow-list, never Harness or host settings. */
export function shellEnvironment(base = process.env, extra = {}) {
  return cleanEnvironment(base, extra);
}
