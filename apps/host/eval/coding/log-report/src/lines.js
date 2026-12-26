export function splitLogLines(text) {
  return String(text).split('\n').filter(Boolean);
}
