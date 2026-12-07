/**
 * Folder paths as the host and the person's own machine write them: the same
 * folder can come back with another separator or a trailing slash, and on
 * Windows a drive letter may be in either case. One comparison for everywhere a
 * path is checked against another — the sidebar's workspaces and a check run's
 * own folder — so two answers never disagree.
 */
export function sameFolder(a: string, b: string) {
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
  const left = norm(a), right = norm(b);
  const windows = /^[a-z]:\//i.test(left) && /^[a-z]:\//i.test(right);
  return windows ? left.toLowerCase() === right.toLowerCase() : left === right;
}
