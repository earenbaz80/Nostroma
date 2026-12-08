/**
 * Import this FIRST in a test that builds the host's native control or starts the host: it points the per-user places the host writes to
 * (the settings file Control reads, the components folder, the app's local data) at a scratch folder.
 * On 2026-10-24 a host test run rewrote the owner's real %LOCALAPPDATA%\Nostroma\app-settings.json (its data_dir became a deleted test folder).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env.NOSTROMA_TEST_KEEP_PROFILE) {
  const scratch = mkdtempSync(join(tmpdir(), 'nostroma-host-test-profile-'));
  // The folder belongs to this process, so it goes when the process does. Every test file that imports this used to leave one
  // behind (233 of them in %TEMP% by 2026-12-08): the run is housekeeping, not something a test asserts. A host still holding a
  // file during shutdown leaves the folder to the OS instead of failing the run.
  process.on('exit', () => {
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
  });
  process.env.NOSTROMA_SETTINGS_FILE = join(scratch, 'app-settings.json');
  process.env.NOSTROMA_COMPONENTS_DIR = join(scratch, 'components');
  process.env.LOCALAPPDATA = join(scratch, 'Local');
  process.env.APPDATA = join(scratch, 'Roaming');
  process.env.XDG_DATA_HOME = join(scratch, 'xdg-data');
  process.env.XDG_STATE_HOME = join(scratch, 'xdg-state');
  process.env.XDG_CONFIG_HOME = join(scratch, 'xdg-config');
}
