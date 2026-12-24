export function formatCounts(counts) {
  return Object.keys(counts).map(key => key + '=' + counts[key]).join(' ');
}
