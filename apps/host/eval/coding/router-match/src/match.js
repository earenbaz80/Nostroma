import { normalizePath } from './normalize.js';

export function matchRoute(pattern, path) {
  const patternParts = normalizePath(pattern).split('/').filter(Boolean);
  const pathParts = normalizePath(path).split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every((part, index) => part === pathParts[index]);
}
