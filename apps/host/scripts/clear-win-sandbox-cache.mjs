/**
 * Show or clear the Windows AppContainer toolchain cache.
 * Usage (from apps/host): npm run clear:win-sandbox-cache [-- --status]
 */
import { clearWindowsSandboxCache, windowsSandboxCacheDir, windowsSandboxCacheInfo } from '../server/agent/own-win-appcontainer.mjs';

if (process.platform !== 'win32') {
  console.error('The AppContainer toolchain cache exists only on Windows.');
  process.exit(1);
}

const mb = bytes => `${(bytes / 1e6).toFixed(1)} MB`;
const statusOnly = process.argv.includes('--status');

if (statusOnly) {
  const info = windowsSandboxCacheInfo(windowsSandboxCacheDir());
  console.log(`AppContainer toolchain cache: ${info.dir}`);
  console.log(info.exists
    ? `${mb(info.bytes)} in ${info.files} files. It is rebuilt on the next sandboxed command.`
    : 'No cache yet. It is created on the first sandboxed command.');
  process.exit(0);
}

const result = clearWindowsSandboxCache();
if (!result.ok) {
  console.error(`Could not clear the AppContainer toolchain cache (${result.dir}): ${result.reason}`);
  if (result.busy) console.error('Wait for the sandboxed command that is preparing it, then run this again.');
  else console.error('Close running agent commands and jobs, then run this again.');
  process.exit(1);
}
if (!result.removed) {
  console.log(`No AppContainer toolchain cache at ${result.dir}.`);
} else {
  console.log(`Removed ${mb(result.bytes)} in ${result.files} files from ${result.dir}.`);
  console.log('It is rebuilt on the next sandboxed command.');
}
