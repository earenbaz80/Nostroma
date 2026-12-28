/**
 * Which remembered model the host starts by itself when it comes up (NOSTROMA_REAL_ENGINE=1): the one loaded last, else the current one.
 */
export function autostartModel(state, env = process.env) {
  return (env.NOSTROMA_REAL_ENGINE) === '1' ? (state?.loaded ?? state?.current ?? null) : null;
}
