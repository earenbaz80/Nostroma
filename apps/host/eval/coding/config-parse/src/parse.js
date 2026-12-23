export function parseConfig(text) {
  const result = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const [key, value] = line.split('=');
    result[key.trim()] = value.trim();
  }
  return result;
}
