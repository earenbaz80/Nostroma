export function normalizePath(path) {
  return String(path).trim().replace(/\/+/g, '/').replace(/\/$/, '') || '/';
}
