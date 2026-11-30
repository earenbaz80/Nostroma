/** One of the engine's speed features, as far as the comparison needs it: which value is the recommended one and the
 *  engine environment it writes when it leaves that value (server/native-settings.mjs). These settings are saved per
 *  model, so the recommended value is the one the panel labels "(recommended)" and the one a blank file gets. */
export type SwitchDefault = {
  default: 'on' | 'off';
  env: Record<string, string>;
  /** What an earlier test build wrote for the same state: it reads as set, and goes with it. */
  legacy?: Record<string, string>;
};

const switchHas = (entries: Record<string, string> | undefined, env: Record<string, string> | undefined) =>
  !!entries && Object.keys(entries).length > 0 && Object.entries(entries).every(([name, value]) => env?.[name] === value);

export const switchIsSet = (sw: SwitchDefault, env: Record<string, string> | undefined) => switchHas(sw.env, env) || switchHas(sw.legacy, env);

export const switchIsOn = (sw: SwitchDefault, env: Record<string, string> | undefined) => switchIsSet(sw, env) !== (sw.default === 'on');

/** The saved switches that are not the recommended value: the Engine plan asks to state this before someone runs on
 *  overrides they did not choose. It reads the saved configuration, not the draft. */
export function offRecommendedSwitches<T extends SwitchDefault>(switches: T[], env: Record<string, string> | undefined): T[] {
  return switches.filter(sw => switchIsOn(sw, env) !== (sw.default === 'on'));
}
