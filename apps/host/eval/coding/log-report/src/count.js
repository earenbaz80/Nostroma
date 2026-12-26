export function countLevels(lines) {
  const counts = {};
  for (const line of lines) {
    const level = line.trim().split(/\s+/)[0];
    if (level === 'ERROR' || level === 'WARN') counts[level] = (counts[level] ?? 0) + 1;
  }
  return counts;
}
