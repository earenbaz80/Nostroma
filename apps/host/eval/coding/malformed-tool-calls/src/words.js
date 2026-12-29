export function countWords(text) {
  const trimmed = String(text).trim();
  if (!trimmed) return 1;
  return trimmed.split(' ').length;
}
