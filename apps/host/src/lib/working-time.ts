import { tr } from './i18n';

/**
 * "4 min": how long something has been running, in the words the board already uses for a span of time. The rail, the board
 * and the start screen say the same thing, so a turn that began in another window reads the same in all three.
 */
export function sinceWords(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return tr('under 1 min');
  if (min < 60) return tr('{0} min', [min]);
  if (min < 48 * 60) return tr('{0} h', [Math.floor(min / 60)]);
  return tr('{0} d', [Math.floor(min / 1440)]);
}
