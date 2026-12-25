import { normalizePath } from './normalize.js';

export function routeParams(pattern, path) {
  const patternParts = normalizePath(pattern).split('/').filter(Boolean);
  const pathParts = normalizePath(path).split('/').filter(Boolean);
  const params = {};
  patternParts.forEach((part, index) => {
    if (part.startsWith(':')) params[part] = pathParts[index];
  });
  return params;
}
