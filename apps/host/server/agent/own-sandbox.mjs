/**
 * Disposable-mirror sandbox for project checks, shell look commands and direct Node/Python scripts
 * on the own runtime.
 *
 * Each run gets a temporary mirror of the chat workspace without secret files, .git or
 * node_modules. Python scripts (including `python -c`), Make targets, canonical shell checks,
 * read-only look commands (ls, cat, grep, git status, ...) and direct Node scripts run inside a
 * real kernel sandbox built with bubblewrap: on Linux directly,
 * and on Windows through WSL2 + bubblewrap. Bubblewrap creates new user, mount, PID, network, IPC
 * and UTS namespaces, drops all capabilities, mounts a minimal read-only root with only /workspace
 * (the mirror) writable and a private ephemeral /tmp, and exits with its parent. The real workspace,
 * its .env files and the host network and process list are not mounted or visible, so a check
 * cannot read secrets, write outside the mirror, open a network connection or see/signal host
 * processes. Read-only PowerShell cmdlets and aliases (Get-ChildItem, Get-Content, ...) are
 * translated to Linux commands for bash inside the sandbox; a cmdlet or parameter without a
 * translation fails closed with powershell_unsupported and a clear reason. Look commands and
 * project checks mount a staged read-only git view (.git for a repository, the gitdir and common
 * dir for a linked worktree) with a sanitized config, so git status/log/diff/branch/show work
 * while remotes, tokens, includes, aliases and hooks stay out; without a kernel sandbox they fail
 * closed with sandbox_unsupported. On native Windows without WSL2 + bubblewrap, supported
 * commands run in a native AppContainer backend when it is available (WSL2 stays preferred when
 * present; NOSTROMA_SANDBOX_BACKEND=appcontainer or windowsBackend: 'appcontainer' selects it
 * explicitly). On macOS, and on native Windows when AppContainer is unavailable, direct Node
 * scripts and canonical package checks whose script is a direct Node program use Node's
 * permission model as a portable fallback when no Linux Node runtime is available. Node releases before
 * v25 do not gate network access with --permission (--allow-net arrived in v25), so the Node
 * permission fallback fails closed with sandbox_unsupported for every direct Node command and
 * canonical Node package check on those releases instead of running without network isolation.
 * Rust canonical checks (`cargo test`, `check`,
 * `clippy`, `build`) run in the kernel sandbox when a Linux Rust toolchain with cargo and rustc is
 * available, and Go canonical checks (`go test`, `vet`, `build`) when a Linux Go toolchain is
 * available, Maven canonical checks (`mvn test`, `verify`, `package`, `build`, `compile`) when a
 * Linux Maven toolchain with mvn and java is available, and Gradle canonical checks (`gradle` or
 * `gradlew` with test, verify, package, build or compile) when a Linux Gradle toolchain with
 * gradle and java is available; each toolchain directory is mounted read-only and Maven/Gradle
 * run offline with caches under /tmp. The cached Maven repository is copied into /tmp/.m2.
 * uv, poetry and pipenv run checks also run in the kernel sandbox when the runner is installed
 * under /usr on the Linux side: uv runs offline with a copy of the host uv cache under
 * /tmp/.cache/uv and its virtualenv under /tmp/.venv. poetry and pipenv use the project's .venv
 * when it exists with a Linux bin/python: .venv is excluded from the mirror, mounted read-only
 * at /toolchain/venv with secret paths replaced by empty mounts, copied to /tmp/.venv with its
 * script shebangs rewritten, and exposed to the runner as the project venv, so installed project
 * dependencies run offline. Without a
 * project venv, poetry runs with POETRY_VIRTUALENVS_CREATE=false against the system Python
 * environment (pytest must be installed under /usr) and pipenv creates a fresh virtualenv
 * under /tmp without network. Without such a toolchain, or for Go, Rust, Maven or Gradle
 * without a Linux toolchain, checks fail closed: runProjectVerification and the shell tool
 * return sandbox_unsupported instead of running them without a sandbox. The mirror is removed
 * after the run. Read-only editor diagnostics shapes reuse the same primitives: Node's permission
 * model with read-only paths and no write permission, and a read-only kernel mirror for Python
 * language servers.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { isSecretPath } from './secret-paths.mjs';
import { cleanEnvironment } from './safe-env.mjs';
import { classifyVerificationCommand } from './own-verification-evidence.mjs';
import { isReadOnlyShell } from './gate-policy.mjs';
import { translateReadOnlyPowerShell } from './own-readonly-powershell.mjs';
import { WIN_APP_CONTAINER, WINDOWS_BACKEND_ENV, prepareWindowsAppContainer, windowsAppContainerBackend, windowsSandboxRoot } from './own-win-appcontainer.mjs';

export const SANDBOX_UNSUPPORTED = 'sandbox_unsupported';
export const POWERSHELL_UNSUPPORTED = 'powershell_unsupported';
const PREWARM_SETTLE_MS = 20_000;
const PREWARM_KEEPALIVE_SECONDS = 300;
let prewarmState = 'idle';
let prewarmChild = null;
let prewarmSettleUntil = 0;
let prewarmExitHooked = false;

function hookPrewarmCleanup() {
  if (prewarmExitHooked) return;
  prewarmExitHooked = true;
  process.once('exit', () => {
    try { prewarmChild?.kill(); } catch { /* best effort */ }
    prewarmChild = null;
  });
}

/** True when Windows can use the WSL2 kernel sandbox now; false while a cold boot settles. */
function kernelSandboxWarm(platform = process.platform) {
  if (platform !== 'win32') return true;
  if (prewarmState === 'booting') return false;
  if (prewarmState === 'settling' && Date.now() < prewarmSettleUntil) return false;
  return true;
}

/**
 * Start the WSL2 distro in the background (Windows only) and keep it alive while the turn
 * runs. A cold WSL2 boot takes tens of seconds and its boot services keep the distro busy for
 * a while after that; until it settles, canonical project checks fall back to the native
 * AppContainer sandbox instead of blocking a turn. Never blocks the event loop.
 */
export function prewarmKernelSandbox(platform = process.platform) {
  if (platform !== 'win32' || prewarmChild) return false;
  if (prewarmState === 'settling' && Date.now() < prewarmSettleUntil) return false;
  prewarmState = 'booting';
  const bootStartedAt = Date.now();
  try {
    const boot = spawn('wsl.exe', ['-e', 'true'], { stdio: 'ignore', windowsHide: true });
    prewarmChild = boot;
    const failed = () => {
      if (prewarmChild !== boot) return;
      prewarmChild = null;
      prewarmState = 'idle';
    };
    boot.on('error', failed);
    boot.on('exit', code => {
      if (prewarmChild !== boot) return;
      prewarmChild = null;
      if (code !== 0) { prewarmState = 'idle'; return; }
      prewarmState = 'settling';
      prewarmSettleUntil = Date.now() + (Date.now() - bootStartedAt > 5_000 ? PREWARM_SETTLE_MS : 0);
      try {
        const keep = spawn('wsl.exe', ['-e', 'sleep', String(PREWARM_KEEPALIVE_SECONDS)], { stdio: 'ignore', windowsHide: true });
        prewarmChild = keep;
        const ended = () => {
          if (prewarmChild !== keep) return;
          prewarmChild = null;
          prewarmState = 'idle';
        };
        keep.on('error', ended);
        keep.on('exit', ended);
        keep.unref();
      } catch { prewarmState = 'idle'; }
    });
    boot.unref();
    hookPrewarmCleanup();
    return true;
  } catch {
    prewarmChild = null;
    prewarmState = 'idle';
    return false;
  }
}
const SKIP_TOP = new Set(['.git', 'node_modules', '.venv']);
const NODE_FLAGS = ['--permission', '--no-addons'];
// Any Node option that grants permissions (or turns the permission model into audit-only mode)
// must never come from a command or package script that the sandbox is meant to contain.
const UNSAFE_NODE_OPTION = /^--?(?:allow-|permission|experimental-permission|no-permission)/i;
const TEST_ISOLATION_OPTION = /^--(?:experimental-)?test-isolation(?:=\S+)?$/i;
/** True when this Node release gates network access under --permission (--allow-net, v25+). */
export function nodePermissionGatesNetwork(flags = process.allowedNodeEnvironmentFlags) {
  try { return Boolean(flags && typeof flags.has === 'function' && flags.has('--allow-net')); } catch { return false; }
}
const KERNEL_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const NATIVE_TIMEOUT_GRACE_MS = 5_000;
const UNSUPPORTED_ECOSYSTEM = /^(?:mvn|gradle|gradlew)\b/i;
const RUNNER_COMMAND = /^(uv|poetry|pipenv)\s+run\b/i;
const PROJECT_VENV_COMMAND = /^\s*(?:poetry|pipenv)\s+run(?=\s|$)/i;
let kernelProbe = null;
let kernelNodeProbe = null;
let kernelRustProbe = null;
let kernelGoProbe = null;
let kernelMavenProbe = null;
let kernelGradleProbe = null;
let kernelUvProbe = null;
let kernelPoetryProbe = null;
let kernelPipenvProbe = null;

const cleanOutput = value => String(value ?? '').replace(/\0/g, '').trim();

/**
 * Remove a temporary sandbox folder. Retries a failed rmSync and reports a warning when the
 * folder still cannot be removed. Returns true only when the folder is gone.
 */
export function removeSandboxDir(dir, { attempts = 3, remove = rmSync, warn = message => console.warn(message) } = {}) {
  if (!dir) return true;
  const total = Math.max(1, Number.isInteger(attempts) ? attempts : 3);
  let lastError = null;
  for (let attempt = 1; attempt <= total; attempt += 1) {
    try {
      remove(dir, { recursive: true, force: true, maxRetries: 5 });
      return true;
    } catch (error) {
      lastError = error;
    }
  }
  try {
    warn(`[nostroma-sandbox] could not remove the temporary sandbox folder after ${total} attempts: ${dir} (${lastError?.message ?? lastError})`);
  } catch { /* logging must never fail cleanup */ }
  return false;
}

function cleanupFor(dir) {
  let cleaned = false;
  return () => {
    if (cleaned) return true;
    cleaned = removeSandboxDir(dir);
    return cleaned;
  };
}

/** True for a command that starts with the Node binary (optionally with simple arguments). */
export function isNodeCommand(command) {
  const raw = String(command ?? '').trim();
  if (!raw) return false;
  if (/[\r\n]/.test(raw)) return false;
  return /^(?:node|node\.exe)(?:\s|$)/i.test(raw);
}

/** True for a Python command this module can launch in its kernel sandbox. */
export function isPythonCommand(command) {
  const raw = String(command ?? '').trim();
  if (!raw || /[\r\n]/.test(raw)) return false;
  return /^(?:python|python3|py)(?:\.exe)?(?:\s|$)/i.test(raw)
    || /^pytest(?:\.exe)?(?:\s|$)/i.test(raw);
}

/** True for a verification command whose ecosystem has no kernel sandbox here. */
export function isUnsupportedEcosystemCommand(command, platform = process.platform) {
  const raw = String(command ?? '').trim();
  if (!raw) return false;
  const info = classifyVerificationCommand(raw);
  const runner = RUNNER_COMMAND.exec(raw)?.[1]?.toLowerCase();
  if (runner) {
    if (!info) return true;
    return !kernelRunnerToolchain(runner, platform).ok;
  }
  const canonical = info?.canonical ?? raw;
  if (UNSUPPORTED_ECOSYSTEM.test(canonical)) {
    if (!info) return true;
    if (/^mvn\b/i.test(canonical)) return !kernelMavenToolchain(platform).ok;
    return !kernelGradleToolchain(platform).ok;
  }
  if (/^cargo(?:\s|$)/i.test(raw) || /^cargo\s/.test(canonical)) {
    return !(info && kernelRustToolchain(platform).ok);
  }
  if (/^go(?:\s|$)/i.test(raw) || /^go\s/.test(canonical)) {
    return !(info && kernelGoToolchain(platform).ok);
  }
  return false;
}

/** True for a canonical verification command supported by the kernel sandbox. */
export function isCanonicalCheckCommand(command, platform = process.platform) {
  const raw = String(command ?? '').trim();
  const info = classifyVerificationCommand(raw);
  if (!info) return false;
  const runner = RUNNER_COMMAND.exec(raw)?.[1]?.toLowerCase();
  if (runner && !kernelRunnerToolchain(runner, platform).ok) return false;
  if (/^mvn\b/i.test(info.canonical)) return kernelMavenToolchain(platform).ok;
  if (/^(?:gradle|gradlew)\b/i.test(info.canonical)) return kernelGradleToolchain(platform).ok;
  if (/^cargo\s/.test(info.canonical)) return kernelRustToolchain(platform).ok;
  if (/^go\s/.test(info.canonical)) return kernelGoToolchain(platform).ok;
  return true;
}

/** True for a direct command that can run inside one of the supported sandboxes. */
export function isSandboxedCommand(command, platform = process.platform) {
  return isNodeCommand(command) || isPythonCommand(command) || isCanonicalCheckCommand(command, platform) || isReadOnlyShell(command);
}

/** First shell-like word of a command, lowercased, quoted parts kept simple. */
export function isPnpmWorkspaceScript(script) {
  const raw = String(script ?? '').trim();
  return /^(?:pnpm|yarn|bun|npm)(?:\s|$)/i.test(raw);
}

/**
 * Check whether a package script can run under a supported sandbox. Direct Node, Python and
 * canonical checks can. Package scripts run in the kernel shell sandbox when requested by the
 * automatic check; unsupported ecosystems (uv/poetry/pipenv run without the runner installed
 * under /usr on Linux, or Go, Rust, Maven or Gradle without a Linux toolchain, and similar)
 * always fail closed.
 */
export function sandboxableScript(script, { packageScript = false } = {}) {
  const raw = String(script ?? '').trim();
  if (!raw) return false;
  if (isUnsupportedEcosystemCommand(raw)) return false;
  if (isNodeCommand(raw) || isPythonCommand(raw) || isCanonicalCheckCommand(raw)) return true;
  return packageScript === true;
}

/**
 * Detect the real kernel sandbox: bubblewrap on Linux, or WSL2 + bubblewrap on Windows.
 * The result is cached for the process. Other platforms fail closed.
 */
export function kernelSandboxBackend(platform = process.platform) {
  if (platform !== 'linux' && platform !== 'win32') {
    return { ok: false, kind: 'unsupported', reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelProbe?.platform === platform) return kernelProbe.backend;
  let backend;
  try {
    if (platform === 'win32') {
      let probe = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        probe = spawnSync('wsl.exe', ['-e', 'bwrap', '--version'], {
          encoding: 'utf8', windowsHide: true, timeout: 60_000,
        });
        if (!probe.error && probe.status === 0) break;
      }
      if (probe.error || probe.status !== 0) {
        backend = { ok: false, kind: 'wsl-bwrap', reason: 'WSL2 with bubblewrap (bwrap) is not available' };
      } else {
        const kernel = spawnSync('wsl.exe', ['-e', 'uname', '-r'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
        backend = {
          ok: true,
          kind: 'wsl-bwrap',
          version: cleanOutput(probe.stdout),
          kernel: kernel.status === 0 ? cleanOutput(kernel.stdout) : '',
        };
      }
    } else {
      const probe = spawnSync('bwrap', ['--version'], { encoding: 'utf8', timeout: 5_000 });
      if (probe.error || probe.status !== 0) {
        backend = { ok: false, kind: 'bwrap', reason: 'bubblewrap (bwrap) is not installed' };
      } else {
        const kernel = spawnSync('uname', ['-r'], { encoding: 'utf8', timeout: 5_000 });
        backend = {
          ok: true,
          kind: 'bwrap',
          version: cleanOutput(probe.stdout),
          kernel: kernel.status === 0 ? cleanOutput(kernel.stdout) : '',
        };
      }
    }
  } catch (error) {
    backend = { ok: false, kind: platform === 'win32' ? 'wsl-bwrap' : 'bwrap', reason: error?.message ?? 'sandbox probe failed' };
  }
  kernelProbe = { platform, backend };
  return backend;
}

/** True when a Linux Node runtime can run inside the kernel sandbox on this platform. */
export function kernelNodeAvailable(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') return false;
  if (kernelNodeProbe?.platform === platform) return kernelNodeProbe.ok;
  let ok = false;
  try {
    if (platform === 'win32') {
      const probe = spawnSync('wsl.exe', ['-e', 'node', '--version'], {
        encoding: 'utf8', windowsHide: true, timeout: 15_000,
      });
      ok = !probe.error && probe.status === 0;
    } else {
      ok = existsSync('/usr/bin/node') || existsSync('/usr/local/bin/node');
    }
  } catch { ok = false; }
  kernelNodeProbe = { platform, ok };
  return ok;
}

/**
 * Linux Rust toolchain that a kernel sandbox can mount read-only, or a reason it cannot.
 * On Windows it probes the WSL2 user's rustc sysroot; on Linux, the host rustc. Cached.
 */
export function kernelRustToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelRustProbe?.platform === platform) return kernelRustProbe.toolchain;
  const probeCommand = 'sysroot=$(rustc --print sysroot 2>/dev/null) && test -x "$sysroot/bin/cargo" && test -x "$sysroot/bin/rustc" && printf %s "$sysroot"';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const sysroot = cleanOutput(probe.stdout);
    toolchain = !probe.error && probe.status === 0 && sysroot.startsWith('/')
      ? { ok: true, sysroot }
      : { ok: false, reason: 'no Linux Rust toolchain (cargo and rustc) is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'Rust toolchain probe failed' };
  }
  kernelRustProbe = { platform, toolchain };
  return toolchain;
}

/**
 * Linux Go toolchain that a kernel sandbox can mount read-only, or a reason it cannot.
 * On Windows it probes the WSL2 user's Go install; on Linux, the host Go. Cached.
 */
export function kernelGoToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelGoProbe?.platform === platform) return kernelGoProbe.toolchain;
  const probeCommand = 'command -v go >/dev/null 2>&1 && goroot=$(go env GOROOT 2>/dev/null) && test -x "$goroot/bin/go" && printf %s "$goroot"';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const root = cleanOutput(probe.stdout);
    toolchain = !probe.error && probe.status === 0 && root.startsWith('/')
      ? { ok: true, root }
      : { ok: false, reason: 'no Linux Go toolchain is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'Go toolchain probe failed' };
  }
  kernelGoProbe = { platform, toolchain };
  return toolchain;
}

/**
 * Linux Maven toolchain that a kernel sandbox can use, or a reason it cannot. Requires mvn and
 * java on the Linux side; a home outside /usr and the local repository (when it exists) are
 * mounted read-only. Cached.
 */
export function kernelMavenToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelMavenProbe?.platform === platform) return kernelMavenProbe.toolchain;
  const probeCommand = 'java_conf() { jh=$(dirname "$(dirname "$(readlink -f "$(command -v java)")")"); f=$(readlink -f "$jh/conf/security/java.security" 2>/dev/null || true); case "$f" in /etc/*) dirname "$(dirname "$f")";; esac; }; command -v java >/dev/null 2>&1 && bin=$(command -v mvn) && real=$(readlink -f "$bin") && home=$(dirname "$(dirname "$real")") && test -x "$home/bin/mvn" && { printf "%s\\n" "$home"; printf "repo=%s\\n" "${HOME:-/root}/.m2/repository"; printf "conf=%s\\n" "$(java_conf)"; }';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const lines = String(probe.stdout ?? '').replace(/\r/g, '').trim().split('\n').filter(Boolean);
    const home = lines[0] ?? '';
    const repo = (lines.find(line => line.startsWith('repo=')) ?? '').slice(5);
    const javaConf = (lines.find(line => line.startsWith('conf=')) ?? '').slice(5);
    toolchain = !probe.error && probe.status === 0 && home.startsWith('/')
      ? { ok: true, home, repo: repo.startsWith('/') ? repo : '', javaConf: javaConf.startsWith('/etc/') ? javaConf : '' }
      : { ok: false, reason: 'no Linux Maven toolchain (mvn and java) is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'Maven toolchain probe failed' };
  }
  kernelMavenProbe = { platform, toolchain };
  return toolchain;
}

/**
 * Linux Gradle toolchain that a kernel sandbox can use, or a reason it cannot. Requires gradle
 * and java on the Linux side; a home outside /usr is mounted read-only. Cached.
 */
export function kernelGradleToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelGradleProbe?.platform === platform) return kernelGradleProbe.toolchain;
  const probeCommand = 'java_conf() { jh=$(dirname "$(dirname "$(readlink -f "$(command -v java)")")"); f=$(readlink -f "$jh/conf/security/java.security" 2>/dev/null || true); case "$f" in /etc/*) dirname "$(dirname "$f")";; esac; }; command -v java >/dev/null 2>&1 && bin=$(command -v gradle) && real=$(readlink -f "$bin") && home=$(dirname "$(dirname "$real")") && test -x "$home/bin/gradle" && { printf "%s\\n" "$home"; printf "conf=%s\\n" "$(java_conf)"; }';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const lines = String(probe.stdout ?? '').replace(/\r/g, '').trim().split('\n').filter(Boolean);
    const home = lines[0] ?? '';
    const javaConf = (lines.find(line => line.startsWith('conf=')) ?? '').slice(5);
    toolchain = !probe.error && probe.status === 0 && home.startsWith('/')
      ? { ok: true, home, javaConf: javaConf.startsWith('/etc/') ? javaConf : '' }
      : { ok: false, reason: 'no Linux Gradle toolchain (gradle and java) is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'Gradle toolchain probe failed' };
  }
  kernelGradleProbe = { platform, toolchain };
  return toolchain;
}

function kernelRunnerToolchain(name, platform) {
  if (name === 'uv') return kernelUvToolchain(platform);
  if (name === 'poetry') return kernelPoetryToolchain(platform);
  return kernelPipenvToolchain(platform);
}

/**
 * Linux uv toolchain that a kernel sandbox can use, or a reason it cannot. uv must be installed
 * under /usr so the sandbox sees it read-only; the host uv cache (when it exists) is reported so
 * the sandbox can mount it read-only and copy it into /tmp. Cached.
 */
export function kernelUvToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelUvProbe?.platform === platform) return kernelUvProbe.toolchain;
  const probeCommand = 'bin=$(command -v uv 2>/dev/null) && real=$(readlink -f "$bin") && case "$real" in /usr/*) ;; *) exit 1;; esac && printf "%s\\n" "$(dirname "$real")" && cache="${HOME:-/root}/.cache/uv" && if test -d "$cache"; then printf "cache=%s\\n" "$cache"; fi';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const lines = String(probe.stdout ?? '').replace(/\r/g, '').trim().split('\n').filter(Boolean);
    const bin = lines[0] ?? '';
    const cache = (lines.find(line => line.startsWith('cache=')) ?? '').slice(6);
    toolchain = !probe.error && probe.status === 0 && bin.startsWith('/usr/')
      ? { ok: true, bin, cache: cache.startsWith('/') ? cache : '' }
      : { ok: false, reason: 'no Linux uv toolchain installed under /usr is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'uv toolchain probe failed' };
  }
  kernelUvProbe = { platform, toolchain };
  return toolchain;
}

/**
 * Linux poetry toolchain that a kernel sandbox can use, or a reason it cannot. Requires poetry
 * and pytest installed under /usr; poetry runs with virtualenv creation disabled against the
 * system environment. Cached.
 */
export function kernelPoetryToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelPoetryProbe?.platform === platform) return kernelPoetryProbe.toolchain;
  const probeCommand = 'command -v pytest >/dev/null 2>&1 && p=$(readlink -f "$(command -v pytest)") && case "$p" in /usr/*) ;; *) exit 1;; esac && bin=$(command -v poetry 2>/dev/null) && real=$(readlink -f "$bin") && case "$real" in /usr/*) ;; *) exit 1;; esac && printf "%s\\n" "$(dirname "$real")"';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const bin = cleanOutput(probe.stdout);
    toolchain = !probe.error && probe.status === 0 && bin.startsWith('/usr/')
      ? { ok: true, bin }
      : { ok: false, reason: 'no Linux poetry toolchain with pytest installed under /usr is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'poetry toolchain probe failed' };
  }
  kernelPoetryProbe = { platform, toolchain };
  return toolchain;
}

/**
 * Linux pipenv toolchain that a kernel sandbox can use, or a reason it cannot. Requires pipenv
 * installed under /usr. Cached.
 */
export function kernelPipenvToolchain(platform = process.platform) {
  if (platform !== 'win32' && platform !== 'linux') {
    return { ok: false, reason: `a kernel sandbox needs Linux bubblewrap or WSL2; ${platform} is unsupported` };
  }
  if (kernelPipenvProbe?.platform === platform) return kernelPipenvProbe.toolchain;
  const probeCommand = 'bin=$(command -v pipenv 2>/dev/null) && real=$(readlink -f "$bin") && case "$real" in /usr/*) ;; *) exit 1;; esac && printf "%s\\n" "$(dirname "$real")"';
  let toolchain;
  try {
    const probe = platform === 'win32'
      ? spawnSync('wsl.exe', ['-e', 'bash', '-lc', probeCommand], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      : spawnSync('bash', ['-lc', probeCommand], { encoding: 'utf8', timeout: 15_000 });
    const bin = cleanOutput(probe.stdout);
    toolchain = !probe.error && probe.status === 0 && bin.startsWith('/usr/')
      ? { ok: true, bin }
      : { ok: false, reason: 'no Linux pipenv toolchain installed under /usr is available for the kernel sandbox' };
  } catch (error) {
    toolchain = { ok: false, reason: error?.message ?? 'pipenv toolchain probe failed' };
  }
  kernelPipenvProbe = { platform, toolchain };
  return toolchain;
}

function toLinuxPath(value, platform) {
  const absolute = resolve(String(value ?? ''));
  if (platform !== 'win32') return absolute.replace(/\\/g, '/');
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(absolute);
  if (!match) return absolute.replace(/\\/g, '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replace(/\\/g, '/')}`;
}

const RESERVED_SANDBOX_ENV = new Set(['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TERM', 'NODE_OPTIONS', 'NODE_PATH', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'BASH_ENV', 'ENV', 'PROMPT_COMMAND']);
const safeExtraEnv = extraEnv => Object.fromEntries(
  Object.entries(extraEnv && typeof extraEnv === 'object' ? extraEnv : {})
    .filter(([key, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)
      && !RESERVED_SANDBOX_ENV.has(key.toUpperCase())
      && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      && !/[\0\r\n]/.test(String(value)))
    .map(([key, value]) => [key, String(value)]),
);

function kernelEnvArgs(rust = null, go = null, maven = null, gradle = null, uv = null, poetry = null, pipenv = null, venv = null, extraEnv = {}) {
  const env = {
    PATH: `${rust?.ok ? '/toolchain/rust/bin:' : ''}${go?.ok ? '/toolchain/go/bin:' : ''}${maven?.ok ? toolchainBin(maven.home, '/toolchain/maven') : ''}${gradle?.ok ? toolchainBin(gradle.home, '/toolchain/gradle') : ''}${uv?.ok ? `${uv.bin}:` : ''}${poetry?.ok ? `${poetry.bin}:` : ''}${pipenv?.ok ? `${pipenv.bin}:` : ''}${venv?.linux ? '/tmp/.venv/bin:' : ''}/workspace/node_modules/.bin:${KERNEL_PATH}`,
    HOME: '/tmp',
    TMPDIR: '/tmp',
    TMP: '/tmp',
    TEMP: '/tmp',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    TERM: 'dumb',
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONNOUSERSITE: '1',
    npm_config_update_notifier: 'false',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_cache: '/tmp/.npm',
    XDG_CACHE_HOME: '/tmp/.cache',
    CI: '1',
  };
  if (rust?.ok) env.CARGO_HOME = '/tmp/.cargo';
  if (gradle?.ok) env.GRADLE_USER_HOME = '/tmp/.gradle';
  if (maven?.ok) env.MAVEN_OPTS = '-Dmaven.repo.local=/tmp/.m2';
  if (uv?.ok) {
    env.UV_CACHE_DIR = '/tmp/.cache/uv';
    env.UV_PROJECT_ENVIRONMENT = '/tmp/.venv';
    env.UV_OFFLINE = '1';
    env.UV_PYTHON_DOWNLOADS = 'never';
  }
  if (poetry?.ok) {
    env.POETRY_VIRTUALENVS_CREATE = 'false';
    env.POETRY_CACHE_DIR = '/tmp/.cache/pypoetry';
    env.POETRY_CONFIG_DIR = '/tmp/.config/pypoetry';
    env.POETRY_DATA_DIR = '/tmp/.local/share/pypoetry';
  }
  if (pipenv?.ok) {
    env.PIPENV_IGNORE_VIRTUALENVS = '1';
    env.PIPENV_NOSPIN = '1';
    env.PIPENV_QUIET = '1';
    env.PIPENV_DONT_USE_PYENV = '1';
    if (venv?.linux) env.PIPENV_VENV_IN_PROJECT = '1';
  }
  if (go?.ok) {
    env.GOCACHE = '/tmp/.gocache';
    env.GOPATH = '/tmp/go';
    env.GOMODCACHE = '/tmp/go/pkg/mod';
    env.GOPROXY = 'off';
    env.GOSUMDB = 'off';
    env.GOTOOLCHAIN = 'local';
    env.CGO_ENABLED = '0';
  }
  const merged = { ...env, ...safeExtraEnv(extraEnv) };
  const args = [];
  for (const [name, value] of Object.entries(merged)) args.push('--setenv', name, value);
  return args;
}

/** Bin folder for a mounted toolchain; homes under /usr stay at their original path. */
function toolchainBin(home, fallbackHome) {
  return home.startsWith('/usr/') ? `${home}/bin:` : `${fallbackHome}/bin:`;
}

/** True when a Maven or Gradle home must be mounted under /toolchain. */
function needsToolchainMount(toolchain) {
  return Boolean(toolchain?.ok && toolchain.home && !toolchain.home.startsWith('/usr/'));
}

function kernelBwrapArgs({ mirror, platform, nodeModules, gitMounts = [], inner, rust = null, go = null, maven = null, gradle = null, uv = null, poetry = null, pipenv = null, venv = null, secretMask = null, extraEnv = {}, mirrorReadOnly = false, extraReadOnlyBinds = [] }) {
  // --tmpfs / starts an empty root; the system directories are read-only and the root is
  // remounted read-only after all mount points exist. Only /workspace (the mirror) and the
  // private /tmp are writable. /proc is a fresh PID namespace, /dev is minimal.
  const args = [
    '--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL',
    '--tmpfs', '/',
    '--ro-bind', '/usr', '/usr',
    '--ro-bind-try', '/etc/passwd', '/etc/passwd',
    '--ro-bind-try', '/etc/group', '/etc/group',
    '--ro-bind-try', '/etc/nsswitch.conf', '/etc/nsswitch.conf',
    '--ro-bind-try', '/etc/os-release', '/etc/os-release',
    '--ro-bind-try', '/etc/alternatives', '/etc/alternatives',
    '--symlink', 'usr/bin', '/bin',
    '--symlink', 'usr/sbin', '/sbin',
    '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64',
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    mirrorReadOnly ? '--ro-bind' : '--bind', toLinuxPath(mirror, platform), '/workspace',
  ];
  // Repository metadata comes from a staged read-only view with a sanitized config (no remotes,
  // includes, aliases or credentials): look commands and project checks can run git, while
  // secrets in .git/config and hooks stay outside the sandbox.
  for (const mount of gitMounts) args.push('--ro-bind', mount.source, mount.target);
  const toolchainDir = rust?.ok || go?.ok || (maven?.ok && maven.repo) || needsToolchainMount(maven) || needsToolchainMount(gradle) || (uv?.ok && uv.cache) || Boolean(venv?.linux);
  if (toolchainDir) args.push('--dir', '/toolchain');
  if (rust?.ok) args.push('--ro-bind', rust.sysroot, '/toolchain/rust');
  if (go?.ok) args.push('--ro-bind', go.root, '/toolchain/go');
  if (needsToolchainMount(maven)) args.push('--ro-bind', maven.home, '/toolchain/maven');
  if (maven?.ok && maven.repo) args.push('--ro-bind', maven.repo, '/toolchain/m2');
  if (needsToolchainMount(gradle)) args.push('--ro-bind', gradle.home, '/toolchain/gradle');
  if (uv?.ok && uv.cache) args.push('--ro-bind-try', uv.cache, '/toolchain/uv-cache');
  if (venv?.linux) {
    args.push('--ro-bind', venv.linux, '/toolchain/venv');
    for (const item of venv.hidden ?? []) {
      const dest = `/toolchain/venv/${item.rel}`;
      if (item.kind === 'dir') args.push('--tmpfs', dest);
      else args.push('--ro-bind', secretMask ?? '/dev/null', dest);
    }
  }
  if (maven?.ok || gradle?.ok) args.push('--ro-bind-try', '/etc/maven', '/etc/maven');
  if (maven?.ok && maven.javaConf) args.push('--ro-bind-try', maven.javaConf, maven.javaConf);
  if (gradle?.ok && gradle.javaConf) args.push('--ro-bind-try', gradle.javaConf, gradle.javaConf);
  if (nodeModules) args.push('--ro-bind', toLinuxPath(nodeModules, platform), '/workspace/node_modules');
  for (const mount of extraReadOnlyBinds) args.push('--ro-bind', mount.source, mount.target);
  args.push('--remount-ro', '/', '--chdir', '/workspace', '--clearenv', ...kernelEnvArgs(rust, go, maven, gradle, uv, poetry, pipenv, venv, extraEnv), ...inner);
  return args;
}

function realNodePath() {
  try { return realpathSync(process.execPath); } catch { return process.execPath; }
}

function copyMirror(workspace, mirror, { includeNodeModules = false, extraFiles = [] } = {}) {
  const root = resolve(workspace);
  cpSync(root, mirror, {
    recursive: true,
    force: true,
    dereference: false,
    filter(source) {
      const rel = resolve(source).slice(root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
      if (!rel) return true;
      const parts = rel.split('/');
      if (parts.some(part => part === '.git')) return false;
      if (!includeNodeModules && parts.includes('node_modules')) return false;
      if (parts.length === 1 && SKIP_TOP.has(parts[0]) && !(includeNodeModules && parts[0] === 'node_modules')) return false;
      if (isSecretPath(rel)) return false;
      try {
        const stat = lstatSync(source);
        if (stat.isSymbolicLink()) return false;
      } catch { return false; }
      return true;
    },
  });
  // Explicit read-only helper files (hook scripts staged by the caller) are copied into a fixed
  // folder of the disposable mirror and disappear with it; host files and secrets stay outside.
  const staged = (Array.isArray(extraFiles) ? extraFiles : [])
    .filter(file => file && typeof file.source === 'string' && typeof file.name === 'string' && file.name)
    .map((file, index) => ({ source: file.source, name: `${index}-${file.name.replace(/[\\/\0]/g, '_')}` }));
  if (staged.length) {
    const extraDir = join(mirror, '.nostroma-hooks');
    mkdirSync(extraDir, { recursive: true });
    for (const file of staged) copyFileSync(file.source, join(extraDir, file.name));
  }
}

function linkNodeModules(workspace, mirror) {
  const source = join(resolve(workspace), 'node_modules');
  if (!existsSync(source)) return null;
  const target = join(mirror, 'node_modules');
  try {
    symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
    return source;
  } catch { return null; }
}

function quoteSh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function writeShim(shimDir, nodePath, permissionArgs) {
  mkdirSync(shimDir, { recursive: true });
  if (process.platform === 'win32') {
    // Use a small Node script instead of node.cmd: batch files lose quoting for node -e.
    const quoted = permissionArgs.map(arg => JSON.stringify(String(arg))).join(', ');
    writeFileSync(join(shimDir, 'node.cjs'), [
      "const { spawnSync } = require('node:child_process');",
      `const args = [${quoted}, ...process.argv.slice(2)];`,
      `const r = spawnSync(${JSON.stringify(nodePath)}, args, { stdio: 'inherit' });`,
      'process.exit(r.status ?? 1);',
      '',
    ].join('\r\n'));
    writeFileSync(join(shimDir, 'node.cmd'), `@echo off\r\n"${nodePath}" "%~dp0node.cjs" %*\r\n`);
  } else {
    const quoted = permissionArgs.map(quoteSh).join(' ');
    const file = join(shimDir, 'node');
    writeFileSync(file, `#!/bin/sh\nexec ${quoteSh(nodePath)} ${quoted} "$@"\n`);
    try { chmodSync(file, 0o755); } catch { /* best effort */ }
  }
}

function permissionArgsFor(reads, writes) {
  const args = [...NODE_FLAGS];
  for (const path of reads) args.push(`--allow-fs-read=${path}`);
  for (const path of writes) args.push(`--allow-fs-write=${path}`);
  return args;
}

/** Split a simple command line into arguments; null when unquoted shell syntax is present. */
function splitDirectArgs(body) {
  const args = [];
  let current = '';
  let quote = null;
  let token = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      if (quote === '"' && ch === '\\' && i + 1 < body.length && ['"', '\\'].includes(body[i + 1])) {
        current += body[i + 1]; i += 1; continue;
      }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; token = true; continue; }
    if (ch === '\\' && i + 1 < body.length && body[i + 1] === ' ') { current += ' '; i += 1; token = true; continue; }
    if (/\s/.test(ch)) {
      if (token) { args.push(current); current = ''; token = false; }
      continue;
    }
    if ('|&;<>()`^'.includes(ch) || ch === '\n' || ch === '\r') return null;
    if (ch === '%' && !token) return null;
    current += ch;
    token = true;
  }
  if (quote) return null;
  if (token) args.push(current);
  return args;
}

function directNodeArgs(command) {
  return splitDirectArgs(String(command).replace(/^\s*(?:node|node\.exe)(?:\s+|$)/i, ''));
}

/** Parse a Python command into a runner invocation; null when it is not safely sandboxable. */
function pythonInvocation(command) {
  const raw = String(command ?? '').trim();
  if (!raw || /[\r\n]/.test(raw)) return null;
  const defaultPython = process.platform === 'win32' ? 'python' : 'python3';
  if (/^pytest(?:\.exe)?(?:\s|$)/i.test(raw)) {
    const args = splitDirectArgs(raw.replace(/^\s*pytest(?:\.exe)?(?:\s+|$)/i, ''));
    if (!args) return null;
    return { bin: defaultPython, mode: 'module', target: 'pytest', args };
  }
  const match = /^\s*(python|python3|py)(?:\.exe)?(?:\s+|$)/i.exec(raw);
  if (!match) return null;
  const parts = splitDirectArgs(raw.slice(match[0].length));
  if (!parts || !parts.length) return null;
  let index = 0;
  while (index < parts.length && /^-(?:u|B|I|s|E|O|OO)$/.test(parts[index])) index += 1;
  const rest = parts.slice(index);
  if (!rest.length) return null;
  if (rest[0] === '-m') {
    const module = rest[1];
    if (!module || !['pytest', 'unittest'].includes(module)) return null;
    return { bin: match[1].toLowerCase(), mode: 'module', target: module, args: rest.slice(2) };
  }
  if (rest[0] === '-c') {
    if (rest.length < 2 || !rest[1].trim()) return null;
    return { bin: match[1].toLowerCase(), mode: 'code', code: rest[1], args: rest.slice(2) };
  }
  if (!/\.py$/i.test(rest[0])) return null;
  return { bin: match[1].toLowerCase(), mode: 'script', target: rest[0], args: rest.slice(1) };
}

/** Host workspace venv usable for poetry/pipenv runs; only Linux virtualenvs with bin/python. */
function projectVenvFor(workspace, platform) {
  try {
    const venv = join(resolve(workspace), '.venv');
    if (!existsSync(join(venv, 'pyvenv.cfg'))) return null;
    let python;
    try { python = lstatSync(join(venv, 'bin', 'python')); } catch { return null; }
    if (!python.isFile() && !python.isSymbolicLink()) return null;
    const hidden = [];
    const walk = (absDir, relDir) => {
      let entries;
      try { entries = readdirSync(absDir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (isSecretPath(rel)) {
          hidden.push({ rel, kind: entry.isDirectory() ? 'dir' : 'file' });
          continue;
        }
        if (entry.isDirectory() && !entry.isSymbolicLink()) walk(join(absDir, entry.name), rel);
      }
    };
    walk(venv, '');
    return { linux: toLinuxPath(venv, platform), hidden };
  } catch { return null; }
}

/** Copy the mounted project venv into /tmp and rewrite script shebangs to its new path. */
function venvWarmScript(venv) {
  const script = [
    'import pathlib,sys',
    'old=sys.argv[1].encode()',
    'new=sys.argv[2].encode()',
    'for p in pathlib.Path("/tmp/.venv/bin").iterdir():',
    '    if p.is_symlink() or not p.is_file(): continue',
    '    try: data=p.read_bytes()',
    '    except OSError: continue',
    '    if data.startswith(b"#!"+old+b"/"): p.write_bytes(b"#!"+new+data[2+len(old):])',
    '',
  ].join('\n');
  return `mkdir -p /tmp/.venv && cp -a /toolchain/venv/. /tmp/.venv/ && python3 -c ${quoteSh(script)} ${quoteSh(venv.linux)} /tmp/.venv; `;
}

/** Bash line run inside the kernel sandbox: cached copies, project venv and offline flags when supported. */
function kernelShellCommand(command, maven = null, gradle = null, uv = null, venv = null, pipenv = null) {
  let line = String(command ?? '');
  if (maven?.ok && /^\s*mvn(?=\s|$)/i.test(line)) line = line.replace(/^(\s*mvn)/i, '$1 -o');
  else if (gradle?.ok && /^\s*(?:\.\/)?(?:gradle|gradlew)(?=\s|$)/i.test(line)) {
    line = line.replace(/^(\s*(?:\.\/)?(?:gradle|gradlew))/i, '$1 --offline --no-daemon');
  } else if (uv?.ok && /^\s*uv\s+run(?=\s|$)/i.test(line)) {
    line = line.replace(/^(\s*uv\s+run)/i, '$1 --offline');
  }
  const isPoetryRun = /^\s*poetry\s+run(?=\s|$)/i.test(line);
  const isPipenvRun = /^\s*pipenv\s+run(?=\s|$)/i.test(line);
  const venvWarm = venv?.linux && (isPoetryRun || (isPipenvRun && pipenv?.ok))
    ? `trap 'rm -f /workspace/.venv' EXIT; ${venvWarmScript(venv)}ln -sfn /tmp/.venv /workspace/.venv; `
    : '';
  const warm = `${maven?.ok && maven.repo ? 'mkdir -p /tmp/.m2 && cp -a /toolchain/m2/. /tmp/.m2/ 2>/dev/null; ' : ''}${uv?.ok && uv.cache ? 'mkdir -p /tmp/.cache/uv && cp -a /toolchain/uv-cache/. /tmp/.cache/uv/ 2>/dev/null; ' : ''}${venvWarm}`;
  return `${warm}${line}`;
}

const ALL_KERNEL_TOOLCHAINS = Object.freeze({ rust: true, go: true, maven: true, gradle: true, uv: true, poetry: true, pipenv: true });

/**
 * Linux toolchains a kernel command can use. Commands that may run arbitrary recipes (package
 * managers, make, package scripts, npx) get every toolchain; direct Node, Python, read-only and
 * ecosystem checks only probe the ecosystem they invoke, so a plain Node command does not pay
 * for seven WSL probes.
 */
function kernelToolchainsFor(command, { packageScript = false } = {}) {
  const raw = String(command ?? '').trim();
  if (packageScript || /^(?:npm|pnpm|yarn|bun|npx|bunx|pnpx|make|gmake)(?:\s|$)/i.test(raw)) return ALL_KERNEL_TOOLCHAINS;
  return {
    rust: /^(?:cargo|rustc)(?:\s|$)/i.test(raw),
    go: /^go(?:\s|$)/i.test(raw),
    maven: /^(?:mvn|mvnw|\.\/mvnw)(?:\s|$)/i.test(raw),
    gradle: /^(?:gradle|gradlew|\.\/gradlew)(?:\s|$)/i.test(raw),
    uv: /^uv(?:\s|$)/i.test(raw),
    poetry: /^poetry(?:\s|$)/i.test(raw),
    pipenv: /^pipenv(?:\s|$)/i.test(raw),
  };
}

const GIT_VIEW_DIRS = ['objects', 'refs', 'reftable', 'worktrees'];

/** Drop remotes, includes, aliases, credentials and other config that could leak secrets or run programs. */
function sanitizedGitConfig(text) {
  const keep = [];
  let skip = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]/.exec(line);
    if (header) {
      const name = header[1].trim().toLowerCase();
      skip = /^(remote|submodule|url|credential|http|include|includeif|alias)(\s|$)/.test(name);
      if (!skip) keep.push(line);
      continue;
    }
    if (skip) continue;
    if (/^\s*(url|pushurl|extraheader|helper|proxy|password|token|credential)\s*=/i.test(line)) continue;
    keep.push(line);
  }
  const body = keep.join('\n').trim();
  return body ? `${body}\n` : '';
}

/** Copy the small read-only git files and a sanitized config into one staged view directory. */
function fillGitView(stage, files, configSource) {
  mkdirSync(stage, { recursive: true });
  for (const file of files) {
    try { copyFileSync(file.source, join(stage, file.name)); } catch { /* optional file */ }
  }
  try { writeFileSync(join(stage, 'config'), sanitizedGitConfig(readFileSync(join(configSource, 'config'), 'utf8'))); } catch { /* no config */ }
}

/**
 * Stage a read-only git metadata view for the kernel sandbox: a main repository's .git, or a
 * linked worktree's gitdir plus its shared common dir. Only HEAD, index, packed refs, a
 * sanitized config and the object/ref directories are exposed; hooks, remotes and secrets stay
 * out. Returns bubblewrap bind mounts plus whether the mirror needs a `.git` pointer file.
 */
function stageGitMetadata({ dir, workspace, platform }) {
  const gitPath = join(resolve(workspace), '.git');
  let stat;
  try { stat = lstatSync(gitPath); } catch { return null; }
  const linked = !stat.isDirectory();
  let gitDir = gitPath;
  let commonDir = gitPath;
  if (linked) {
    try {
      const match = /^gitdir:\s*(.+?)\s*$/im.exec(readFileSync(gitPath, 'utf8'));
      if (!match) return null;
      gitDir = resolve(dirname(gitPath), match[1].trim());
      commonDir = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
    } catch { return null; }
  }
  if (!existsSync(join(gitDir, 'HEAD')) || !existsSync(commonDir)) return null;
  const mounts = [];
  const headFiles = ['HEAD', 'index', 'ORIG_HEAD'].filter(name => existsSync(join(gitDir, name)))
    .map(name => ({ name, source: join(gitDir, name) }));
  const commonFiles = ['packed-refs', 'shallow'].filter(name => existsSync(join(commonDir, name)))
    .map(name => ({ name, source: join(commonDir, name) }));
  try {
    if (!linked) {
      const stage = join(dir, 'gitdir-view');
      fillGitView(stage, [...headFiles, ...commonFiles], commonDir);
      for (const name of GIT_VIEW_DIRS) {
        const source = join(commonDir, name);
        if (!existsSync(source)) continue;
        mkdirSync(join(stage, name), { recursive: true });
        mounts.push({ source: toLinuxPath(source, platform), target: `/workspace/.git/${name}` });
      }
      mounts.unshift({ source: toLinuxPath(stage, platform), target: '/workspace/.git' });
      return { mounts, linked: false };
    }
    const gitStage = join(dir, 'gitdir-view');
    fillGitView(gitStage, headFiles, gitDir);
    writeFileSync(join(gitStage, 'commondir'), '/gitcommon\n');
    const commonStage = join(dir, 'gitcommon-view');
    fillGitView(commonStage, commonFiles, commonDir);
    for (const name of GIT_VIEW_DIRS) {
      const source = join(commonDir, name);
      if (!existsSync(source)) continue;
      mkdirSync(join(commonStage, name), { recursive: true });
      mounts.push({ source: toLinuxPath(source, platform), target: `/gitcommon/${name}` });
    }
    mounts.unshift(
      { source: toLinuxPath(gitStage, platform), target: '/gitdir' },
      { source: toLinuxPath(commonStage, platform), target: '/gitcommon' },
    );
    return { mounts, linked: true };
  } catch { return null; }
}

function prepareKernelSandbox(workspace, { command = '', env = process.env, platform = process.platform, kind = 'shell', invocation = null, readOnly = false, packageScript = false, extraFiles = [], extraEnv = {}, innerTimeoutMs = 0 } = {}) {
  const backend = kernelSandboxBackend(platform);
  if (!backend.ok) return { ok: false, error: SANDBOX_UNSUPPORTED };
  let kernelCommand = command;
  if (readOnly && kind === 'shell') {
    const translated = translateReadOnlyPowerShell(command, { platform, workspace });
    if (!translated.ok) return { ok: false, error: POWERSHELL_UNSUPPORTED, reason: translated.reason };
    kernelCommand = translated.command;
  }
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'nostroma-kernel-sandbox-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    copyMirror(workspace, mirror, { extraFiles });
    const nodeModulesPath = join(resolve(workspace), 'node_modules');
    const nodeModules = existsSync(nodeModulesPath) ? nodeModulesPath : null;
    const gitMetadata = stageGitMetadata({ dir, workspace, platform });
    const gitMounts = gitMetadata?.mounts ?? [];
    if (gitMetadata?.linked) writeFileSync(join(mirror, '.git'), 'gitdir: /gitdir\n');
    const needs = kernelToolchainsFor(kernelCommand, { packageScript });
    const rust = needs.rust ? kernelRustToolchain(platform) : null;
    const go = needs.go ? kernelGoToolchain(platform) : null;
    const maven = needs.maven ? kernelMavenToolchain(platform) : null;
    const gradle = needs.gradle ? kernelGradleToolchain(platform) : null;
    const uv = needs.uv ? kernelUvToolchain(platform) : null;
    const poetry = needs.poetry ? kernelPoetryToolchain(platform) : null;
    const pipenv = needs.pipenv ? kernelPipenvToolchain(platform) : null;
    const rawCommand = String(kernelCommand ?? '').trim();
    const venv = kind === 'shell' && PROJECT_VENV_COMMAND.test(rawCommand) ? projectVenvFor(workspace, platform) : null;
    const secretMaskPath = join(dir, 'secret-mask');
    writeFileSync(secretMaskPath, '');
    const inner = kind === 'python'
      ? (invocation.mode === 'module'
        ? ['python3', '-m', invocation.target, ...invocation.args]
        : invocation.mode === 'code'
          ? ['python3', '-c', invocation.code, ...invocation.args]
          : ['python3', invocation.target, ...invocation.args])
      : ['/bin/bash', '-lc', kernelShellCommand(kernelCommand, maven, gradle, uv, venv, pipenv)];
    // A caller with its own timeout (hooks) wraps the inner command so timeout(1) kills the
    // whole process group inside the namespace: the hook and every child it started.
    const guardedInner = Number.isFinite(innerTimeoutMs) && innerTimeoutMs > 0
      ? ['/usr/bin/timeout', '--signal=TERM', '--kill-after=2s', `${Math.max(0.1, innerTimeoutMs / 1000)}s`, ...inner]
      : inner;
    const bwrapArgs = kernelBwrapArgs({ mirror, platform, nodeModules, gitMounts, inner: guardedInner, rust, go, maven, gradle, uv, poetry, pipenv, venv, secretMask: toLinuxPath(secretMaskPath, platform), extraEnv });
    const launch = platform === 'win32'
      ? { file: 'wsl.exe', args: ['-e', 'bwrap', ...bwrapArgs] }
      : { file: 'bwrap', args: bwrapArgs };
    const cleanEnv = cleanEnvironment(env);
    const pathValue = cleanEnv.PATH ?? cleanEnv.Path ?? process.env.PATH ?? KERNEL_PATH;
    const hostEnv = { ...cleanEnv, PATH: pathValue, Path: pathValue };
    const cleanup = cleanupFor(dir);
    return {
      ok: true, dir, mirror, cwd: mirror, env: hostEnv, cleanup, launch,
      backend: backend.kind, kernel: backend.kernel,
    };
  } catch (error) {
    if (dir) removeSandboxDir(dir);
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

export function nativeWindowsRequested(platform, windowsBackend) {
  if (platform !== 'win32') return false;
  if (windowsBackend === 'appcontainer' || process.env[WINDOWS_BACKEND_ENV] === 'appcontainer') return true;
  if (!windowsAppContainerBackend(platform).ok) return false;
  return !kernelSandboxBackend(platform).ok;
}

/**
 * Native Windows AppContainer sandbox: used on win32 when WSL2 + bubblewrap is unavailable (or
 * selected explicitly). Same disposable mirror and policy as the kernel sandbox, with a staged
 * read-only Node/Python toolchain and a Job Object for the tree.
 */
function prepareNativeWindowsSandbox(root, { command, env = process.env, platform = 'win32', readOnly = false, packageScript = false, timeoutMs = 0, extraFiles = [], extraEnv = {} }) {
  const backend = windowsAppContainerBackend(platform);
  if (!backend.ok) return { ok: false, error: SANDBOX_UNSUPPORTED };
  let dir;
  try {
    dir = mkdtempSync(join(windowsSandboxRoot(), 'run-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    // The container cannot traverse arbitrary host ancestors, so a link to the real
    // node_modules breaks Node's realpathSync. Copy it into the disposable mirror for Node and
    // package-script runs instead; secrets and .git are still filtered out.
    const includeNodeModules = !readOnly && (isNodeCommand(command) || isCanonicalCheckCommand(command) || packageScript);
    copyMirror(root, mirror, { includeNodeModules, extraFiles });
    const prepared = prepareWindowsAppContainer({ dir, mirror, workspace: root, command, env, readOnly, timeoutMs, extraEnv: safeExtraEnv(extraEnv) });
    if (!prepared.ok) {
      try { prepared.undo?.(); } catch { /* none */ }
      removeSandboxDir(dir);
      return prepared;
    }
    const baseCleanup = cleanupFor(dir);
    const cleanup = () => {
      try { prepared.undo?.(); } catch { /* keep cleaning the folder */ }
      const removed = baseCleanup();
      if (removed) { try { prepared.undo?.(); } catch { /* retry a failed unmount after the folder is gone */ } }
      return removed;
    };
    return {
      ok: true, dir, mirror, cwd: prepared.cwd ?? mirror, env: prepared.env, cleanup, launch: prepared.launch,
      stdinPath: prepared.stdinPath,
      backend: WIN_APP_CONTAINER, kernel: '',
    };
  } catch (error) {
    if (dir) removeSandboxDir(dir);
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

function preparePythonSandbox(workspace, command, { env = process.env, platform = process.platform, windowsBackend = null, timeoutMs = 0, extraFiles = [], extraEnv = {}, innerTimeoutMs = 0 } = {}) {
  const root = String(workspace ?? '').trim();
  if (!root) return { ok: false, error: 'no_workspace' };
  const invocation = pythonInvocation(command);
  if (!invocation) return { ok: false, error: SANDBOX_UNSUPPORTED };
  if (nativeWindowsRequested(platform, windowsBackend)) {
    return prepareNativeWindowsSandbox(root, { command, env, platform, timeoutMs, extraFiles, extraEnv });
  }
  return prepareKernelSandbox(root, { command, env, platform, kind: 'python', invocation, extraFiles, extraEnv, innerTimeoutMs });
}

/**
/** Script name behind a canonical package-manager check such as `npm run --silent test`. */
function packageScriptName(raw) {
  const parts = splitDirectArgs(raw);
  if (!parts || !parts.length) return null;
  const bin = parts[0].toLowerCase().replace(/\.(?:cmd|exe|bat)$/, '');
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(bin)) return null;
  let name = null;
  let usedRun = false;
  for (const token of parts.slice(1)) {
    if (token === 'run' || token === 'run-script') { usedRun = true; continue; }
    if (token.startsWith('-')) continue;
    if (name) return null;
    name = token;
  }
  if (!name) return null;
  if (bin === 'bun' && !usedRun) return null;
  return name === 't' && bin === 'npm' ? 'test' : name;
}

/** Resolve a package-manager check to a direct Node script for the permission sandbox. */
function resolveNodePackageScript(root, raw) {
  const name = packageScriptName(raw);
  if (!name) return null;
  let pkg;
  try { pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { return null; }
  const script = pkg?.scripts?.[name];
  if (typeof script !== 'string' || !script.trim()) return null;
  const clean = script.trim();
  if (!isNodeCommand(clean)) return null;
  // A shell chain or redirection cannot be expressed as a direct permission-sandbox launch.
  return directNodeArgs(clean) ? clean : null;
}

/** Node's own permission sandbox: a disposable mirror with network, children and outside paths denied. */
function prepareNodePermissionSandbox(root, raw, { env = process.env, networkPermission = nodePermissionGatesNetwork(), extraFiles = [], extraEnv = {} } = {}) {
  // Node before v25 has no network permission under --permission. Do not run any direct Node
  // command (or canonical Node package check) with an open network, so fail closed unless the
  // kernel sandbox is used.
  if (!networkPermission) return { ok: false, error: SANDBOX_UNSUPPORTED };
  // Only a plain `node ...` command line can be launched directly. Shell chains, pipes,
  // redirections or unbalanced quotes fail closed instead of falling back to cmd.exe or /bin/sh.
  const parsedArgs = directNodeArgs(raw);
  if (!parsedArgs) return { ok: false, error: SANDBOX_UNSUPPORTED };
  if (parsedArgs.some(arg => UNSAFE_NODE_OPTION.test(arg))) return { ok: false, error: SANDBOX_UNSUPPORTED };
  // Node's test runner normally starts a child process for each file. Run it in-process
  // instead so the sandbox can keep --allow-child-process off. Rewrite only tokenized
  // options so quoted code passed to -e/--eval is never altered.
  let evalIndex = -1;
  for (let i = 0; i < parsedArgs.length; i += 1) {
    const arg = parsedArgs[i];
    if (['-e', '--eval', '-p', '--print'].includes(arg)) { evalIndex = i; break; }
    if (!arg.startsWith('-')) break;
  }
  const launchArgs = [];
  for (let i = 0; i < parsedArgs.length; i += 1) {
    const arg = parsedArgs[i];
    if ((evalIndex === -1 || i < evalIndex) && TEST_ISOLATION_OPTION.test(arg)) continue;
    launchArgs.push(i === evalIndex && arg === '-e' ? '--eval' : arg);
  }
  const testIndex = launchArgs.indexOf('--test');
  // Node 24+ accepts --test-isolation; Node 22 only accepts the experimental spelling. Older
  // releases have no in-process isolation and keep the default child isolation (which the
  // permission model already denies), so nothing extra is added there.
  const isolationArg = testIndex === -1 ? null
    : process.allowedNodeEnvironmentFlags?.has?.('--test-isolation') ? '--test-isolation=none'
      : Number.parseInt(String(process.versions?.node ?? '').split('.')[0], 10) >= 22 ? '--experimental-test-isolation=none'
        : null;
  if (testIndex !== -1 && isolationArg) launchArgs.splice(testIndex + 1, 0, isolationArg);
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'nostroma-sandbox-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    copyMirror(root, mirror, { extraFiles });
    const nodeModules = linkNodeModules(root, mirror);
    const temp = join(dir, 'tmp');
    mkdirSync(temp, { recursive: true });
    const shimDir = join(dir, 'bin');
    const nodePath = realNodePath();
    const reads = [mirror, dir, dirname(nodePath)];
    if (nodeModules) reads.push(nodeModules);
    const writes = [dir];
    const permissionArgs = permissionArgsFor(reads, writes);
    writeShim(shimDir, nodePath, permissionArgs);
    const safeEnv = cleanEnvironment(env);
    const pathValue = `${shimDir}${delimiter}${safeEnv.PATH ?? safeEnv.Path ?? ''}`;
    const cleanEnv = {
      ...safeEnv,
      ...safeExtraEnv(extraEnv),
      PATH: pathValue,
      Path: pathValue,
      TMP: temp, TEMP: temp, TMPDIR: temp,
      NODE_OPTIONS: '',
    };
    const launch = { file: nodePath, args: [...permissionArgs, ...launchArgs] };
    const cleanup = cleanupFor(dir);
    return { ok: true, dir, mirror, cwd: mirror, env: cleanEnv, cleanup, launch };
  } catch (error) {
    if (dir) removeSandboxDir(dir);
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

/**
 * Prepare a disposable mirror and the command to run inside it.
 * @returns {{ok:true, dir:string, mirror:string, cwd:string, env:NodeJS.ProcessEnv, cleanup:()=>boolean, launch:{file:string,args:string[]}}} | {ok:false, error:string}
 */
export function prepareSandbox(workspace, { command, env = process.env, platform = process.platform, packageScript = false, networkPermission = nodePermissionGatesNetwork(), windowsBackend = null, timeoutMs = 0, extraFiles = [], extraEnv = {}, innerTimeoutMs = 0 } = {}) {
  const root = String(workspace ?? '').trim();
  if (!root) return { ok: false, error: 'no_workspace' };
  const raw = String(command ?? '').trim();
  if (!raw) return { ok: false, error: SANDBOX_UNSUPPORTED };
  if (isUnsupportedEcosystemCommand(raw)) return { ok: false, error: SANDBOX_UNSUPPORTED };
  const forcedNative = platform === 'win32'
    && (windowsBackend === 'appcontainer' || process.env[WINDOWS_BACKEND_ENV] === 'appcontainer');
  const nativeWin = nativeWindowsRequested(platform, windowsBackend);
  // Only canonical project checks use AppContainer while a cold WSL2 boot settles. Direct
  // commands keep their normal backend so PID and process semantics do not change by timing.
  const checkNativeWin = () => nativeWin || (platform === 'win32' && !forcedNative && !kernelSandboxWarm(platform)
    && windowsAppContainerBackend(platform).ok);
  if (isPythonCommand(raw)) {
    return preparePythonSandbox(root, raw, {
      env, platform, windowsBackend: nativeWin ? 'appcontainer' : windowsBackend, timeoutMs, extraFiles, extraEnv, innerTimeoutMs,
    });
  }
  if (isNodeCommand(raw)) {
    if (nativeWin) return prepareNativeWindowsSandbox(root, { command: raw, env, platform, timeoutMs, extraFiles, extraEnv });
    if (kernelNodeAvailable(platform) && kernelSandboxBackend(platform).ok) {
      return prepareKernelSandbox(root, { command: raw, env, platform, kind: 'shell', extraFiles, extraEnv, innerTimeoutMs });
    }
    return prepareNodePermissionSandbox(root, raw, { env, networkPermission, extraFiles, extraEnv });
  }
  if (isCanonicalCheckCommand(raw)) {
    if (checkNativeWin()) return prepareNativeWindowsSandbox(root, { command: raw, env, platform, packageScript, timeoutMs, extraFiles, extraEnv });
    if (kernelSandboxBackend(platform).ok) {
      return prepareKernelSandbox(root, { command: raw, env, platform, kind: 'shell', packageScript, extraFiles, extraEnv, innerTimeoutMs });
    }
    // Native Windows without AppContainer and macOS have no bubblewrap. A canonical package check whose script is a
    // direct Node program still runs under the Node permission mirror instead of refusing.
    const script = packageScript ? null : resolveNodePackageScript(root, raw);
    if (script) return prepareNodePermissionSandbox(root, script, { env, networkPermission, extraFiles, extraEnv });
    return { ok: false, error: SANDBOX_UNSUPPORTED };
  }
  if (isReadOnlyShell(raw)) {
    if (nativeWin) return prepareNativeWindowsSandbox(root, { command: raw, env, platform, readOnly: true, timeoutMs, extraFiles, extraEnv });
    return prepareKernelSandbox(root, { command: raw, env, platform, kind: 'shell', readOnly: true, extraFiles, extraEnv, innerTimeoutMs });
  }
  if (packageScript) {
    if (checkNativeWin()) return prepareNativeWindowsSandbox(root, { command: raw, env, platform, packageScript: true, timeoutMs, extraFiles, extraEnv });
    return prepareKernelSandbox(root, { command: raw, env, platform, kind: 'shell', packageScript: true, extraFiles, extraEnv, innerTimeoutMs });
  }
  return { ok: false, error: SANDBOX_UNSUPPORTED };
}

/**
 * Prepare a read-only Node sandbox for a short script (editor diagnostics): a disposable mirror
 * without secret files or .git, with the project node_modules linked read-only, Node's permission
 * model with read-only paths and no write permission, no child processes, no addons and (on Node
 * 25+) no network. The project workspace itself is never mounted; the process can only read the
 * mirror and the explicit read-only paths (the worker and the TypeScript package).
 */
export function prepareReadOnlyNodeSandbox(workspace, {
  args = [], readPaths = [], env = process.env, networkPermission = nodePermissionGatesNetwork(),
} = {}) {
  if (!networkPermission) return { ok: false, error: SANDBOX_UNSUPPORTED };
  if (!Array.isArray(args) || !args.length) return { ok: false, error: SANDBOX_UNSUPPORTED };
  const root = String(workspace ?? '').trim();
  if (!root) return { ok: false, error: 'no_workspace' };
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'nostroma-readonly-sandbox-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    copyMirror(root, mirror);
    const nodeModules = linkNodeModules(root, mirror);
    const temp = join(dir, 'tmp');
    mkdirSync(temp, { recursive: true });
    const nodePath = realNodePath();
    const reads = new Set([mirror, dirname(nodePath)]);
    if (nodeModules) reads.add(resolve(nodeModules));
    for (const item of Array.isArray(readPaths) ? readPaths : []) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const resolved = resolve(item);
      if (existsSync(resolved)) reads.add(resolved);
    }
    const permissionArgs = [...NODE_FLAGS, ...[...reads].map(path => `--allow-fs-read=${path}`)];
    const safeEnv = cleanEnvironment(env);
    const cleanEnv = {
      ...safeEnv,
      TMP: temp, TEMP: temp, TMPDIR: temp,
      NODE_OPTIONS: '',
    };
    const launch = { file: nodePath, args: [...permissionArgs, ...args.map(String)] };
    const cleanup = cleanupFor(dir);
    return { ok: true, dir, mirror, cwd: mirror, env: cleanEnv, cleanup, launch, backend: 'node-permission' };
  } catch (error) {
    if (dir) removeSandboxDir(dir);
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

/**
 * Prepare a read-only kernel sandbox (bubblewrap on Linux, WSL2 + bubblewrap on Windows) for a
 * short command that pipes JSON on stdin and stdout (editor diagnostics workers). The workspace
 * is a disposable mirror mounted read-only (no secret files, .git or node_modules), the network
 * and host processes are unshared, capabilities are dropped, /tmp is private and writable, and
 * an optional project Linux .venv is mounted read-only and copied to /tmp/.venv.
 */
export function prepareReadOnlyKernelSandbox(workspace, {
  inner = [], env = process.env, platform = process.platform, extraFiles = [], stageFiles = [], extraEnv = {},
  includeNodeModules = true, useProjectVenv = false, extraReadOnlyBinds = [],
} = {}) {
  const backend = kernelSandboxBackend(platform);
  if (!backend.ok) return { ok: false, error: SANDBOX_UNSUPPORTED };
  if (!Array.isArray(inner) || !inner.length) return { ok: false, error: SANDBOX_UNSUPPORTED };
  const root = String(workspace ?? '').trim();
  if (!root) return { ok: false, error: 'no_workspace' };
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'nostroma-lsp-sandbox-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    copyMirror(root, mirror, { extraFiles });
    const staged = (Array.isArray(stageFiles) ? stageFiles : [])
      .filter(file => file && typeof file.source === 'string' && typeof file.name === 'string' && file.name && !/[\\/]/.test(file.name));
    if (staged.length) {
      const extraDir = join(mirror, '.nostroma-lsp');
      mkdirSync(extraDir, { recursive: true });
      for (const file of staged) copyFileSync(resolve(file.source), join(extraDir, file.name));
    }
    const nodeModulesPath = join(resolve(root), 'node_modules');
    const nodeModules = includeNodeModules && existsSync(nodeModulesPath) ? nodeModulesPath : null;
    if (nodeModules) mkdirSync(join(mirror, 'node_modules'), { recursive: true });
    const venv = useProjectVenv ? projectVenvFor(root, platform) : null;
    const secretMaskPath = join(dir, 'secret-mask');
    writeFileSync(secretMaskPath, '');
    const mounts = [];
    for (const item of Array.isArray(extraReadOnlyBinds) ? extraReadOnlyBinds : []) {
      const source = item?.source ? resolve(String(item.source)) : '';
      const target = typeof item?.target === 'string' ? item.target : '';
      if (!source || !target.startsWith('/workspace/') || target.includes('..')) continue;
      const rel = target.slice('/workspace/'.length);
      mkdirSync(join(mirror, ...rel.split('/')), { recursive: true });
      mounts.push({ source: toLinuxPath(source, platform), target });
    }
    const bwrapArgs = kernelBwrapArgs({
      mirror, platform, nodeModules, inner, venv,
      secretMask: toLinuxPath(secretMaskPath, platform), extraEnv,
      mirrorReadOnly: true, extraReadOnlyBinds: mounts,
    });
    const launch = platform === 'win32'
      ? { file: 'wsl.exe', args: ['-e', 'bwrap', ...bwrapArgs] }
      : { file: 'bwrap', args: bwrapArgs };
    // The launcher itself needs the host PATH (to find wsl.exe on Windows), while the sandbox
    // gets its own fixed environment through --clearenv. A test-supplied env cannot hide the
    // launcher.
    const baseEnv = cleanEnvironment(process.env);
    const extra = cleanEnvironment(env);
    const pathValue = baseEnv.PATH ?? baseEnv.Path ?? process.env.PATH ?? KERNEL_PATH;
    const hostEnv = { ...baseEnv, ...extra, PATH: pathValue, Path: pathValue };
    if (platform === 'win32') {
      const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
      if (!hostEnv.SystemRoot) hostEnv.SystemRoot = systemRoot;
      if (!hostEnv.windir) hostEnv.windir = systemRoot;
    }
    const cleanup = cleanupFor(dir);
    return {
      ok: true, dir, mirror, cwd: mirror, env: hostEnv, cleanup, launch,
      backend: backend.kind, kernel: backend.kernel, venv: Boolean(venv?.linux),
    };
  } catch (error) {
    if (dir) removeSandboxDir(dir);
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

/**
 * Prepare a read-only AppContainer sandbox for Python editor diagnostics on Windows without WSL.
 * The workspace is a disposable mirror without secret files, .git, node_modules or .venv; the
 * mirror is granted read-only to the container (no write), the network is absent and the job
 * object kills the tree. A Windows project `.venv` site-packages is granted read-only and mapped
 * to a temporary subst drive as PYTHONPATH; a project node_modules/pyright is granted read-only
 * and mounted on its own temporary subst drive. The Python worker reads its request from a file
 * in the mirror because the AppContainer launcher does not attach stdin.
 */
export function prepareReadOnlyAppContainerSandbox(workspace, {
  files = [], workerFile = '', preloadFile = '', env = process.env, platform = process.platform, timeoutMs = 0,
} = {}) {
  if (platform !== 'win32' || !windowsAppContainerBackend(platform).ok) {
    return { ok: false, error: SANDBOX_UNSUPPORTED };
  }
  if (!workerFile || !existsSync(workerFile) || !preloadFile || !existsSync(preloadFile)) {
    return { ok: false, error: 'sandbox_failed', reason: 'the Python diagnostics worker is missing' };
  }
  const root = String(workspace ?? '').trim();
  if (!root) return { ok: false, error: 'no_workspace' };
  let dir;
  try {
    dir = mkdtempSync(join(windowsSandboxRoot(), 'run-lsp-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    copyMirror(root, mirror);
    const extraDir = join(mirror, '.nostroma-lsp');
    mkdirSync(extraDir, { recursive: true });
    copyFileSync(workerFile, join(extraDir, 'own-lsp-py-worker.py'));
    copyFileSync(preloadFile, join(extraDir, 'nostroma-node-preload.cjs'));

    const resolvedRoot = resolve(root);
    const venvRoot = join(resolvedRoot, '.venv');
    const venvSite = join(venvRoot, 'Lib', 'site-packages');
    const venvPython = join(venvRoot, 'Scripts', 'python.exe');
    const pythonPath = existsSync(venvPython) && existsSync(venvSite) ? [venvSite] : [];

    const nodePyright = join(resolvedRoot, 'node_modules', 'pyright');
    let nodePyrightFile = null;
    if (existsSync(join(nodePyright, 'bin', 'pyright'))) nodePyrightFile = join('bin', 'pyright');
    else if (existsSync(join(nodePyright, 'index.js'))) nodePyrightFile = 'index.js';

    const tmp = join(dir, 'tmp');
    mkdirSync(join(tmp, 'appdata'), { recursive: true });
    mkdirSync(join(tmp, 'localappdata'), { recursive: true });
    const childEnv = {
      ...cleanEnvironment(env),
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONNOUSERSITE: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      APPDATA: join(tmp, 'appdata'),
      LOCALAPPDATA: join(tmp, 'localappdata'),
    };
    const prepared = prepareWindowsAppContainer({
      dir, mirror, workspace: resolvedRoot,
      command: 'python .nostroma-lsp/own-lsp-py-worker.py .nostroma-lsp/request.json',
      env: childEnv, readOnly: false, mirrorReadOnly: true,
      pythonPath, extraReadOnlyMounts: nodePyrightFile ? [nodePyright] : [], timeoutMs,
    });
    if (!prepared.ok) {
      try { prepared.undo?.(); } catch { /* none */ }
      removeSandboxDir(dir);
      return prepared;
    }
    const pyrightMount = nodePyrightFile
      ? (prepared.mounts ?? []).find(mount => resolve(mount.source) === resolve(nodePyright))
      : null;
    const nodePyrightServer = nodePyrightFile && pyrightMount
      ? { kind: 'pyright', command: 'node', args: [join(pyrightMount.root, nodePyrightFile)] }
      : null;
    const pythonServers = [
      { kind: 'pylsp', command: 'python', args: ['-m', 'pylsp'] },
      { kind: 'pyright', command: 'python', args: ['-m', 'pyright'] },
    ];
    const servers = pythonPath.length
      ? [...pythonServers, ...(nodePyrightServer ? [nodePyrightServer] : [])]
      : [...(nodePyrightServer ? [nodePyrightServer] : []), ...pythonServers];
    writeFileSync(join(extraDir, 'request.json'), JSON.stringify({
      files: (Array.isArray(files) ? files : []).map(String),
      servers,
      preload: '.nostroma-lsp/nostroma-node-preload.cjs',
    }));
    const baseCleanup = cleanupFor(dir);
    const cleanup = () => {
      try { prepared.undo?.(); } catch { /* keep cleaning the folder */ }
      const removed = baseCleanup();
      if (removed) { try { prepared.undo?.(); } catch { /* retry a failed unmount after the folder is gone */ } }
      return removed;
    };
    return {
      ok: true, dir, mirror, cwd: prepared.cwd ?? mirror, env: prepared.env, cleanup, launch: prepared.launch,
      backend: WIN_APP_CONTAINER, kernel: '', noStdin: true,
    };
  } catch (error) {
    if (dir) removeSandboxDir(dir);
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

/** Run a short Node command in a fresh sandbox and collect its result. Used by tests and probes. */
export function runSandboxedSync(workspace, command, { timeoutMs = 30_000, env = process.env, platform = process.platform, networkPermission, windowsBackend = null } = {}) {
  const prepared = prepareSandbox(workspace, { command, env, platform, networkPermission, timeoutMs, windowsBackend });
  if (!prepared.ok) return { ok: false, error: prepared.error, exitCode: null, output: '' };
  try {
    const result = spawnSync(prepared.launch.file, prepared.launch.args, {
      cwd: prepared.cwd,
      env: prepared.env,
      encoding: 'utf8',
      timeout: prepared.backend === WIN_APP_CONTAINER ? timeoutMs + NATIVE_TIMEOUT_GRACE_MS : timeoutMs,
      windowsHide: true,
      shell: false,
    });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    return {
      ok: !result.error && result.status === 0,
      exitCode: Number.isInteger(result.status) ? result.status : null,
      output,
      error: result.error?.code ?? null,
    };
  } finally {
    prepared.cleanup();
  }
}

/** Read a file from the mirror during a run, mostly for diagnostics. */
export function readMirrorFile(prepared, rel) {
  try { return readFileSync(join(prepared.mirror, rel), 'utf8'); } catch { return null; }
}
