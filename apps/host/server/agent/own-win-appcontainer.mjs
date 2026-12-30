/**
 * Native Windows sandbox backend for the own agent, built on AppContainer.
 *
 * An AppContainer process has no network capability by default and can only read or write the
 * objects whose ACL grants its container SID. This module stages read-only copies of Node and
 * Python in a per-user cache, grants the container read access to them (and modify access only to
 * the disposable mirror and its private temp folder), and launches the command through a small
 * PowerShell 5.1 + C# helper that creates the profile, starts the process suspended, assigns a
 * kill-on-close Job Object, resumes it and returns the exit code with stdout/stderr captured.
 *
 * On win32 it is selected automatically when WSL2 + bubblewrap is unavailable. WSL2 +
 * bubblewrap stays preferred when present; NOSTROMA_SANDBOX_BACKEND=appcontainer (or the explicit
 * `windowsBackend: 'appcontainer'` option) selects AppContainer anyway.
 *
 * Known limit: Node child_process pipes inside AppContainer. Released Node 24 and 26 bundle
 * libuv 1.52.1, which names child stdio and IPC pipes under the global \\.\pipe\uv namespace.
 * AppContainer only permits named pipes under \\.\pipe\LOCAL, so CreateNamedPipe fails with
 * access denied and libuv retries forever: child_process.spawn with stdio 'pipe' or 'ipc'
 * hangs. No official Node release ships libuv 1.53 yet, so `appContainerNodeOptions()` always
 * adds `--test-isolation=none` through NODE_OPTIONS when the runtime supports it, keeping
 * `node --test` in one process; other commands ignore it. Tests that must start a child use
 * stdio 'ignore' or 'inherit'. Do not grant extra AppContainer privileges to work around the
 * limit.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const WIN_APP_CONTAINER = 'win-appcontainer';
export const WINDOWS_BACKEND_ENV = 'NOSTROMA_SANDBOX_BACKEND';
const CONTAINER_NAME = 'Nostroma.Agent.Sandbox';
const HELPER_DIR_NAME = 'nostroma-win-sandbox-helper';
const CACHE_DIR_NAME = 'nostroma-win-sandbox-cache';

const CSHARP_SOURCE = `
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class NostromaAppContainer
{
    [StructLayout(LayoutKind.Sequential)]
    struct SECURITY_CAPABILITIES { public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFOW
    {
        public int cb; public IntPtr lpReserved; public IntPtr lpDesktop; public IntPtr lpTitle;
        public int dwX; public int dwY; public int dwXSize; public int dwYSize; public int dwXCountChars;
        public int dwYCountChars; public int dwFillAttribute; public int dwFlags;
        public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2;
        public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct STARTUPINFOEXW { public STARTUPINFOW StartupInfo; public IntPtr lpAttributeList; }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId; }

    [StructLayout(LayoutKind.Sequential)]
    struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public bool bInheritHandle; }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS { public ulong ReadOperationCount; public ulong WriteOperationCount; public ulong OtherOperationCount; public ulong ReadTransferCount; public ulong WriteTransferCount; public ulong OtherTransferCount; }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string pszAppContainerName, string pszDisplayName, string pszDescription, IntPtr pCapabilities, uint dwCapabilityCount, out IntPtr ppSidAppContainerSid);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    static extern int DeriveAppContainerSidFromAppContainerName(string pszAppContainerName, out IntPtr ppSidAppContainerSid);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool ConvertSidToStringSid(IntPtr pSid, out IntPtr ptrSid);

    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref UIntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, UIntPtr Attribute, IntPtr lpValue, UIntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll")]
    static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string lpApplicationName, IntPtr lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, IntPtr lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll")]
    static extern uint ResumeThread(IntPtr hThread);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpInfo, uint cbInfo);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr hJob, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, ref SECURITY_ATTRIBUTES lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    static IntPtr EnsureSid(string name)
    {
        IntPtr sid = IntPtr.Zero;
        int hr = CreateAppContainerProfile(name, name, "Nostroma agent sandbox", IntPtr.Zero, 0, out sid);
        if ((uint)hr == 0x800700B7u)
        {
            hr = DeriveAppContainerSidFromAppContainerName(name, out sid);
        }
        if (hr != 0) throw new Exception(string.Format("AppContainer profile failed: 0x{0:X8}", hr));
        return sid;
    }

    public static string Sid(string name)
    {
        IntPtr sid = EnsureSid(name);
        IntPtr text;
        if (!ConvertSidToStringSid(sid, out text)) throw new Exception("ConvertSidToStringSid failed");
        string value = Marshal.PtrToStringUni(text);
        LocalFree(text);
        return value;
    }

    static IntPtr OpenInheritable(string path)
    {
        SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
        sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
        sa.bInheritHandle = true;
        IntPtr h = CreateFileW(path, 0x40000000u, 7u, ref sa, 2u, 0x80u, IntPtr.Zero);
        if (h == new IntPtr(-1)) throw new Exception("cannot open output file: " + path);
        return h;
    }

    static IntPtr OpenInheritableInput(string path)
    {
        SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
        sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
        sa.bInheritHandle = true;
        IntPtr h = CreateFileW(path, 0x80000000u, 7u, ref sa, 3u, 0x80u, IntPtr.Zero);
        if (h == new IntPtr(-1)) throw new Exception("cannot open input file: " + path);
        return h;
    }

    static void Pump(string path, ref long offset, bool toError)
    {
        try
        {
            if (!File.Exists(path)) return;
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                if (fs.Length <= offset) return;
                fs.Seek(offset, SeekOrigin.Begin);
                byte[] buffer = new byte[8192];
                Stream target = toError ? Console.OpenStandardError() : Console.OpenStandardOutput();
                int read;
                while ((read = fs.Read(buffer, 0, buffer.Length)) > 0)
                {
                    target.Write(buffer, 0, read);
                    offset += read;
                }
                target.Flush();
            }
        }
        catch { }
    }

    public static int Run(string name, string commandLine, string cwd, string outPath, string errPath, string inPath, int timeoutMs)
    {
        IntPtr sid = EnsureSid(name);
        IntPtr hOut = OpenInheritable(outPath);
        IntPtr hErr = OpenInheritable(errPath);
        IntPtr hIn = OpenInheritableInput(inPath);
        IntPtr attr = IntPtr.Zero;
        IntPtr scPtr = IntPtr.Zero;
        IntPtr handlesPtr = IntPtr.Zero;
        IntPtr siexPtr = IntPtr.Zero;
        IntPtr infoPtr = IntPtr.Zero;
        IntPtr cmdPtr = IntPtr.Zero;
        IntPtr job = IntPtr.Zero;
        PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
        bool created = false;
        bool finished = false;
        try
        {
            UIntPtr attrSize = UIntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 3, 0, ref attrSize);
            attr = Marshal.AllocHGlobal((int)attrSize.ToUInt64());
            if (!InitializeProcThreadAttributeList(attr, 3, 0, ref attrSize)) throw new Exception("InitializeProcThreadAttributeList failed");

            SECURITY_CAPABILITIES sc = new SECURITY_CAPABILITIES();
            sc.AppContainerSid = sid;
            sc.Capabilities = IntPtr.Zero;
            sc.CapabilityCount = 0;
            sc.Reserved = 0;
            int scSize = Marshal.SizeOf(typeof(SECURITY_CAPABILITIES));
            scPtr = Marshal.AllocHGlobal(scSize);
            Marshal.StructureToPtr(sc, scPtr, false);
            if (!UpdateProcThreadAttribute(attr, 0, (UIntPtr)0x00020009UL, scPtr, (UIntPtr)scSize, IntPtr.Zero, IntPtr.Zero)) throw new Exception("UpdateProcThreadAttribute(appcontainer) failed");

            // Inherit only the two output files. The helper's own stdio handles (Node's pipes)
            // must never leak into the AppContainer tree, or a lingering child keeps them open.
            int handlesSize = IntPtr.Size * 3;
            handlesPtr = Marshal.AllocHGlobal(handlesSize);
            Marshal.WriteIntPtr(handlesPtr, 0, hOut);
            Marshal.WriteIntPtr(handlesPtr, IntPtr.Size, hErr);
            Marshal.WriteIntPtr(handlesPtr, IntPtr.Size * 2, hIn);
            if (!UpdateProcThreadAttribute(attr, 0, (UIntPtr)0x00020002UL, handlesPtr, (UIntPtr)handlesSize, IntPtr.Zero, IntPtr.Zero)) throw new Exception("UpdateProcThreadAttribute(handle list) failed");

            STARTUPINFOEXW siex = new STARTUPINFOEXW();
            siex.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEXW));
            siex.StartupInfo.dwFlags = 0x00000100;
            siex.StartupInfo.hStdInput = hIn;
            siex.StartupInfo.hStdOutput = hOut;
            siex.StartupInfo.hStdError = hErr;
            siex.lpAttributeList = attr;
            int siexSize = Marshal.SizeOf(typeof(STARTUPINFOEXW));
            siexPtr = Marshal.AllocHGlobal(siexSize);
            Marshal.StructureToPtr(siex, siexPtr, false);

            job = CreateJobObjectW(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Exception("CreateJobObject failed: " + Marshal.GetLastWin32Error());
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = 0x00002000u;
            int infoSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            infoPtr = Marshal.AllocHGlobal(infoSize);
            Marshal.StructureToPtr(info, infoPtr, false);
            if (!SetInformationJobObject(job, 9, infoPtr, (uint)infoSize)) throw new Exception("SetInformationJobObject failed: " + Marshal.GetLastWin32Error());

            cmdPtr = Marshal.StringToHGlobalUni(commandLine);
            uint flags = 0x00080000u | 0x00000004u | 0x08000000u | 0x00000400u;
            if (!CreateProcessW(null, cmdPtr, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, cwd, siexPtr, out pi))
                throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
            created = true;
            if (!AssignProcessToJobObject(job, pi.hProcess))
                throw new Exception("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
            ResumeThread(pi.hThread);

            // Wait in short slices and copy new bytes from the redirected files to this helper's
            // stdio, so foreground timeouts and background jobs see live output before exit.
            long started = DateTime.UtcNow.Ticks;
            long outPos = 0;
            long errPos = 0;
            bool timedOut = false;
            bool done = false;
            while (!done)
            {
                long elapsed = (long)((DateTime.UtcNow.Ticks - started) / TimeSpan.TicksPerMillisecond);
                long remaining = timeoutMs > 0 ? timeoutMs - elapsed : 1000000;
                if (timeoutMs > 0 && remaining <= 0) { timedOut = true; break; }
                uint slice = (uint)Math.Min(50, remaining > 0 ? remaining : 50);
                uint waited = WaitForSingleObject(pi.hProcess, slice);
                Pump(outPath, ref outPos, false);
                Pump(errPath, ref errPos, true);
                if (waited == 0x00000000u) done = true;
            }
            // Kill the whole tree: on timeout this stops the command, and after a normal exit it
            // removes any child the command left behind so nothing outlives the run.
            TerminateJobObject(job, timedOut ? 124u : 0u);
            WaitForSingleObject(pi.hProcess, 5000u);
            finished = true;
            uint code = 0;
            GetExitCodeProcess(pi.hProcess, out code);
            int exitCode = timedOut ? 124 : (int)code;
            CloseHandle(hOut); hOut = IntPtr.Zero;
            CloseHandle(hErr); hErr = IntPtr.Zero;
            Pump(outPath, ref outPos, false);
            Pump(errPath, ref errPos, true);
            return exitCode;
        }
        finally
        {
            if (created && !finished && pi.hProcess != IntPtr.Zero)
            {
                try { TerminateProcess(pi.hProcess, 1); WaitForSingleObject(pi.hProcess, 2000u); } catch { }
            }
            if (job != IntPtr.Zero) CloseHandle(job);
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            if (cmdPtr != IntPtr.Zero) Marshal.FreeHGlobal(cmdPtr);
            if (infoPtr != IntPtr.Zero) Marshal.FreeHGlobal(infoPtr);
            if (handlesPtr != IntPtr.Zero) Marshal.FreeHGlobal(handlesPtr);
            if (siexPtr != IntPtr.Zero) Marshal.FreeHGlobal(siexPtr);
            if (scPtr != IntPtr.Zero) Marshal.FreeHGlobal(scPtr);
            if (attr != IntPtr.Zero) { DeleteProcThreadAttributeList(attr); Marshal.FreeHGlobal(attr); }
            if (hIn != IntPtr.Zero) CloseHandle(hIn);
            if (hOut != IntPtr.Zero) CloseHandle(hOut);
            if (hErr != IntPtr.Zero) CloseHandle(hErr);
        }
    }
}
`;

const PS_HELPER = `param([string]$ConfigPath)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$config = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
Add-Type -TypeDefinition @'
${CSHARP_SOURCE}
'@
if ($config.mode -eq 'sid') { $sid = [NostromaAppContainer]::Sid($config.name); [System.IO.File]::WriteAllText($config.out, $sid, (New-Object System.Text.UTF8Encoding($false))); exit 0 }
$timeoutMs = 0
if ($null -ne $config.timeoutMs) { $timeoutMs = [int]$config.timeoutMs }
exit [NostromaAppContainer]::Run($config.name, $config.commandLine, $config.cwd, $config.stdout, $config.stderr, $config.stdin, $timeoutMs)
`;

const cleanOutput = value => String(value ?? '').replace(/\0/g, '').trim();

function powershellPath() {
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const full = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (existsSync(full)) return full;
  const probe = spawnSync('where', ['powershell.exe'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  if (!probe.error && probe.status === 0) return String(probe.stdout).split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0] ?? null;
  return null;
}

function helperDir() {
  const dir = join(tmpdir(), HELPER_DIR_NAME);
  mkdirSync(dir, { recursive: true });
  // One immutable launcher file per helper content: concurrent host processes never rewrite the
  // script another process is running, and a changed helper lands in a new file.
  const hash = createHash('sha256').update(PS_HELPER).digest('hex').slice(0, 16);
  const ps1 = join(dir, `launcher-${hash}.ps1`);
  if (!existsSync(ps1)) {
    const temp = join(dir, `launcher-${hash}.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(temp, PS_HELPER);
    try { renameSync(temp, ps1); } catch { try { rmSync(temp, { force: true }); } catch { /* another process won */ } }
  }
  return { dir, ps1 };
}

/** Cross-process lock folder shared by host processes of the current user. */
function lockPath(name) {
  const dir = join(tmpdir(), HELPER_DIR_NAME, 'locks');
  mkdirSync(dir, { recursive: true });
  return join(dir, name);
}

function acquireLock(lockDir, timeoutMs, staleMs = 10 * 60_000) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lockDir);
      return true;
    } catch (error) {
      if (error?.code !== 'EEXIST') return false;
      try {
        const info = statSync(lockDir);
        if (Date.now() - info.mtimeMs > staleMs) { rmSync(lockDir, { recursive: true, force: true }); continue; }
      } catch { continue; /* lock released between calls */ }
      if (Date.now() - started >= timeoutMs) return false;
      sleepSync(100);
    }
  }
}

function releaseLock(lockDir) {
  if (!lockDir) return;
  try { rmSync(lockDir, { recursive: true, force: true }); } catch { /* best effort */ }
}

let rootCache = null;

/**
 * Base folder for the AppContainer mirror and the read-only toolchain cache. It lives under
 * C:\Users\Public because the container can traverse its ancestors (Everyone), while this
 * subfolder removes inheritance and keeps only the current user full control plus, once known,
 * read/traverse for the container SID.
 */
export function windowsSandboxRoot() {
  if (rootCache) return rootCache;
  const publicDir = process.env.PUBLIC || 'C:\\Users\\Public';
  const base = join(publicDir, 'NostromaSandbox');
  mkdirSync(base, { recursive: true });
  const lock = join(base, '.locked');
  if (!existsSync(lock)) {
    const guard = lockPath('setup');
    if (acquireLock(guard, 60_000)) {
      try {
        if (!existsSync(lock)) {
          const user = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : (process.env.USERNAME || '');
          const locked = spawnSync('icacls', [base, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`, '/Q'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
          if (!locked.error && locked.status === 0) writeFileSync(lock, '');
        }
      } finally { releaseLock(guard); }
    }
  }
  rootCache = base;
  return base;
}

/** Folder that holds the read-only Node and Python copies used by AppContainer runs. */
export function windowsSandboxCacheDir(root = windowsSandboxRoot()) {
  return join(root, CACHE_DIR_NAME);
}

/** Files and bytes inside the AppContainer toolchain cache. Missing folders report zero. */
export function windowsSandboxCacheInfo(cacheDir = windowsSandboxCacheDir()) {
  let bytes = 0;
  let files = 0;
  const exists = existsSync(cacheDir);
  if (exists) {
    const pending = [cacheDir];
    while (pending.length) {
      const current = pending.pop();
      let entries;
      try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) {
          pending.push(full);
          continue;
        }
        try {
          bytes += lstatSync(full).size;
          files += 1;
        } catch { /* the file left while counting */ }
      }
    }
  }
  return { dir: cacheDir, exists, bytes, files };
}

/**
 * Remove the AppContainer toolchain cache on demand. The cache is rebuilt on the next sandboxed
 * command. It waits for a running stage operation and leaves mirrors (`run-*`) untouched.
 */
export function clearWindowsSandboxCache({ cacheDir = windowsSandboxCacheDir(), waitMs = 5_000 } = {}) {
  const held = [];
  try {
    for (const name of ['stage-node', 'stage-python']) {
      const guard = lockPath(name);
      if (!acquireLock(guard, waitMs)) {
        return { ok: false, removed: false, busy: true, reason: 'the toolchain cache is being prepared by another process', ...windowsSandboxCacheInfo(cacheDir) };
      }
      held.push(guard);
    }
    const info = windowsSandboxCacheInfo(cacheDir);
    if (!info.exists) return { ok: true, removed: false, ...info };
    try {
      rmSync(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      return { ok: false, removed: false, reason: error?.message ?? 'could not remove the toolchain cache', ...info };
    }
    return { ok: true, removed: true, ...info, exists: false };
  } finally {
    for (const guard of held.reverse()) releaseLock(guard);
  }
}

let probeCache = null;

/** True when this Windows host can create a Nostroma AppContainer and run the helper. Cached. */
export function windowsAppContainerBackend(platform = process.platform) {
  if (platform !== 'win32') return { ok: false, kind: WIN_APP_CONTAINER, reason: 'AppContainer is a Windows backend' };
  if (probeCache) return probeCache;
  let backend;
  try {
    const ps = powershellPath();
    if (!ps) {
      backend = { ok: false, kind: WIN_APP_CONTAINER, reason: 'Windows PowerShell is not available' };
    } else {
      const { dir, ps1 } = helperDir();
      const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const configPath = join(dir, `probe-${stamp}.json`);
      const outPath = join(dir, `sid-${stamp}.txt`);
      writeFileSync(configPath, JSON.stringify({ mode: 'sid', name: CONTAINER_NAME, out: outPath }));
      try {
        const probe = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, configPath], {
          encoding: 'utf8', windowsHide: true, timeout: 90_000,
        });
        let sid = '';
        try { sid = cleanOutput(readFileSync(outPath, 'utf8')); } catch { /* helper failed */ }
        backend = !probe.error && probe.status === 0 && /^S-1-15-2-\d+/.test(sid)
          ? { ok: true, kind: WIN_APP_CONTAINER, sid, version: 'AppContainer', kernel: '' }
          : { ok: false, kind: WIN_APP_CONTAINER, reason: cleanOutput(probe.stderr) || probe.error?.message || 'AppContainer probe failed' };
      } finally {
        try { rmSync(configPath, { force: true }); } catch { /* none */ }
        try { rmSync(outPath, { force: true }); } catch { /* none */ }
      }
    }
  } catch (error) {
    backend = { ok: false, kind: WIN_APP_CONTAINER, reason: error?.message ?? 'AppContainer probe failed' };
  }
  if (backend.ok) {
    // Keep the base traversable for the container, but owned by the current user only.
    try {
      const base = windowsSandboxRoot();
      const guard = lockPath('base-grant');
      if (acquireLock(guard, 60_000)) {
        try { spawnSync('icacls', [base, '/grant', `*${backend.sid}:(OI)(CI)RX`, '/Q'], { windowsHide: true, timeout: 30_000 }); }
        finally { releaseLock(guard); }
      }
    } catch { /* grant failures surface when the mirror is prepared */ }
  }
  probeCache = backend;
  return backend;
}

function grant(dir, sid, perm) {
  const result = spawnSync('icacls', [dir, '/grant:r', `*${sid}:${perm}`, '/T', '/C', '/Q'], {
    encoding: 'utf8', windowsHide: true, timeout: 300_000,
  });
  return !result.error && result.status === 0;
}

/** Grant the container read-only access to a folder tree through NTFS inheritance. */
function grantReadOnly(dir, sid) {
  const target = resolve(String(dir ?? ''));
  if (!target || !existsSync(target)) return false;
  // An inheritable ACE on the folder reaches existing children through NTFS inheritance without
  // walking and rewriting every file (a full venv can hold thousands of files). This stays fast
  // and also covers a venv that is replaced later at the same path.
  const result = spawnSync('icacls', [target, '/grant:r', `*${sid}:(OI)(CI)RX`, '/Q'], {
    encoding: 'utf8', windowsHide: true, timeout: 60_000,
  });
  return !result.error && result.status === 0;
}

function stageToolchain(cacheRoot, name, sourceDir, version, mainExe, sid) {
  const dest = join(cacheRoot, name);
  const marker = join(dest, '.nostroma-stage.json');
  // Serialize the copy and recursive grant across host processes: tests and chats can prepare
  // sandboxes at the same time and share this cache.
  const guard = lockPath(`stage-${name}`);
  if (!acquireLock(guard, 300_000)) return null;
  try {
    let current = null;
    try { current = JSON.parse(readFileSync(marker, 'utf8')); } catch { /* not staged yet */ }
    const valid = current && current.source === sourceDir && current.version === version && existsSync(join(dest, mainExe));
    if (!valid) {
      rmSync(dest, { recursive: true, force: true, maxRetries: 5 });
      mkdirSync(dest, { recursive: true });
      cpSync(sourceDir, dest, { recursive: true, force: true, dereference: true });
    }
    // The recursive grant is slow on a full Node install, so record the SID in the marker and
    // repeat it only when the staged tree is new or the container SID changed. Later runs rely on
    // the inherited ACE from the sandbox root.
    if (!valid || current?.sid !== sid) {
      if (!grant(dest, sid, '(OI)(CI)RX')) return null;
      writeFileSync(marker, JSON.stringify({ source: sourceDir, version, sid }));
    }
    return dest;
  } finally {
    releaseLock(guard);
  }
}

function stageNode(cacheRoot, sid) {
  const exe = realpathSync(process.execPath);
  const sourceDir = dirname(exe);
  const stat = statSync(exe);
  return stageToolchain(cacheRoot, 'node', sourceDir, `${process.version}:${stat.size}:${stat.mtimeMs}`, 'node.exe', sid);
}

function stagePython(cacheRoot, sid) {
  let found = null;
  for (const candidate of ['python', 'python3', 'py']) {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    if (probe.error || probe.status !== 0) continue;
    const exe = cleanOutput(probe.stdout).split(/\r?\n/).pop();
    if (exe && existsSync(exe)) { found = exe; break; }
  }
  if (!found) return null;
  const real = realpathSync(found);
  const sourceDir = dirname(real);
  const stat = statSync(real);
  return stageToolchain(cacheRoot, 'python', sourceDir, `${stat.size}:${stat.mtimeMs}`, 'python.exe', sid);
}

const SUBST_LETTERS = ['Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'];
const SUBST_SLEEP = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  try { Atomics.wait(SUBST_SLEEP, 0, 0, ms); } catch { /* timing hint only */ }
}

function substDriveMapped(letter) {
  try { return existsSync(`${letter}:\\`); } catch { return false; }
}

function mapDrive(targetDir, exclude = new Set()) {
  for (const letter of SUBST_LETTERS) {
    if (exclude.has(letter)) continue;
    const guard = lockPath(`subst-${letter}`);
    const held = acquireLock(guard, 5_000);
    if (!held) continue;
    let keep = false;
    try {
      if (substDriveMapped(letter)) continue;
      const mapped = spawnSync('subst', [`${letter}:`, targetDir], { windowsHide: true, encoding: 'utf8', timeout: 15_000 });
      if (!mapped.error && mapped.status === 0) {
        if (substDriveMapped(letter)) { keep = true; return { letter, guard }; }
        spawnSync('subst', [`${letter}:`, '/D'], { windowsHide: true, timeout: 15_000 });
      }
    } finally {
      if (!keep) releaseLock(guard);
    }
  }
  return null;
}

/** Remove one subst unit, retrying until the drive is gone. Idempotent. */
function unmapMirrorDrive(letter) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!substDriveMapped(letter)) return true;
    const unmounted = spawnSync('subst', [`${letter}:`, '/D'], { windowsHide: true, encoding: 'utf8', timeout: 15_000 });
    if (!unmounted.error && unmounted.status === 0 && !substDriveMapped(letter)) return true;
    sleepSync(100);
  }
  return !substDriveMapped(letter);
}

/**
 * NODE_OPTIONS for a Node process inside the AppContainer. No official Node release includes
 * libuv 1.53 yet, so the named-pipe limit applies to every supported runtime: force the test
 * runner in-process when the Node release has the isolation flag, and add nothing when it does
 * not.
 */
export function appContainerNodeOptions({ allowedFlags = process.allowedNodeEnvironmentFlags } = {}) {
  try {
    if (allowedFlags?.has?.('--test-isolation')) return '--test-isolation=none';
    if (allowedFlags?.has?.('--experimental-test-isolation')) return '--experimental-test-isolation=none';
  } catch { /* fall through */ }
  return '';
}

/**
 * Prepare the launch for one native Windows AppContainer run. The caller already created the
 * mirror and copied the workspace without secrets.
 */
export function prepareWindowsAppContainer({
  dir, mirror, command, env = process.env, readOnly = false, mirrorReadOnly = false, nodeModules = null,
  pythonPath = [], extraReadOnlyDirs = [], extraReadOnlyMounts = [], timeoutMs = 0, extraEnv = {},
}) {
  const backend = windowsAppContainerBackend('win32');
  if (!backend.ok) return { ok: false, error: 'sandbox_unsupported', reason: backend.reason };
  let undo = () => true;
  try {
    const ps = powershellPath();
    if (!ps) return { ok: false, error: 'sandbox_failed', reason: 'Windows PowerShell is not available' };
    const sid = backend.sid;
    const mirrorDir = resolve(mirror);
    const tmp = join(dir, 'tmp');
    mkdirSync(tmp, { recursive: true });
    if (!grant(mirrorDir, sid, mirrorReadOnly ? '(OI)(CI)RX' : '(OI)(CI)M')) return { ok: false, error: 'sandbox_failed', reason: 'cannot grant the mirror to the container' };
    if (!grant(tmp, sid, '(OI)(CI)M')) return { ok: false, error: 'sandbox_failed', reason: 'cannot grant the temp folder to the container' };
    for (const item of Array.isArray(extraReadOnlyDirs) ? extraReadOnlyDirs : []) {
      const source = typeof item === 'string' ? resolve(item) : '';
      if (source && existsSync(source) && !grantReadOnly(source, sid)) {
        return { ok: false, error: 'sandbox_failed', reason: 'cannot grant the read-only toolchain to the container' };
      }
    }
    const cacheRoot = join(windowsSandboxRoot(), CACHE_DIR_NAME);
    mkdirSync(cacheRoot, { recursive: true });
    const nodeDir = stageNode(cacheRoot, sid);
    if (!nodeDir) return { ok: false, error: 'sandbox_failed', reason: 'cannot stage Node for the container' };
    const pythonDir = stagePython(cacheRoot, sid);
    if (nodeModules && existsSync(nodeModules)) grant(resolve(nodeModules), sid, '(OI)(CI)RX');

    // Node's realpathSync walks every ancestor with lstat; an AppContainer token cannot lstat
    // C:\\ or the user's profile. Map the granted mirror and the staged Node folder to temporary
    // subst drives, so relative requires, the mirror cwd and npm-cli.js resolve from a drive
    // root without widening any host ACL. Both units always leave through undo().
    let substDrive = null;
    let substGuard = null;
    let nodeDrive = null;
    let nodeGuard = null;
    const readOnlyMaps = [];
    undo = () => {
      let ok = true;
      const remaining = [];
      for (const mapped of readOnlyMaps) {
        if (unmapMirrorDrive(mapped.letter)) releaseLock(mapped.guard);
        else { remaining.push(mapped); ok = false; }
      }
      readOnlyMaps.length = 0;
      readOnlyMaps.push(...remaining);
      if (substDrive) {
        if (unmapMirrorDrive(substDrive)) { releaseLock(substGuard); substGuard = null; substDrive = null; }
        else ok = false;
      }
      if (nodeDrive) {
        if (unmapMirrorDrive(nodeDrive)) { releaseLock(nodeGuard); nodeGuard = null; nodeDrive = null; }
        else ok = false;
      }
      return ok;
    };
    const mirrorMap = mapDrive(mirrorDir);
    substDrive = mirrorMap?.letter ?? null;
    substGuard = mirrorMap?.guard ?? null;
    const nodeMap = mapDrive(nodeDir, substDrive ? new Set([substDrive]) : new Set());
    nodeDrive = nodeMap?.letter ?? null;
    nodeGuard = nodeMap?.guard ?? null;
    const driveRootOf = letter => letter + ':' + String.fromCharCode(92);
    const nodeRoot = nodeDrive ? driveRootOf(nodeDrive) : nodeDir;
    const usedDrives = new Set([substDrive, nodeDrive].filter(Boolean));
    const pythonRoots = [];
    const mounts = [];
    const mountReadOnly = (source, label) => {
      if (!grantReadOnly(source, sid)) {
        try { undo(); } catch { /* keep the original error */ }
        return { error: 'sandbox_failed', reason: `cannot grant ${label} to the container` };
      }
      const mapped = mapDrive(source, usedDrives);
      if (!mapped) {
        try { undo(); } catch { /* keep the original error */ }
        return { error: 'sandbox_failed', reason: `cannot map ${label} for the container` };
      }
      readOnlyMaps.push(mapped);
      usedDrives.add(mapped.letter);
      const root = driveRootOf(mapped.letter);
      mounts.push({ source, root });
      return { root };
    };
    if (Array.isArray(pythonPath) && pythonPath.length) {
      for (const item of pythonPath) {
        const source = typeof item === 'string' ? resolve(item) : '';
        if (!source || !existsSync(source)) continue;
        const mounted = mountReadOnly(source, 'the Python packages');
        if (mounted.error) return mounted;
        pythonRoots.push(mounted.root);
      }
    }
    if (Array.isArray(extraReadOnlyMounts) && extraReadOnlyMounts.length) {
      for (const item of extraReadOnlyMounts) {
        const source = typeof item === 'string' ? resolve(item) : '';
        if (!source || !existsSync(source)) continue;
        const mounted = mountReadOnly(source, 'the read-only package');
        if (mounted.error) return mounted;
      }
    }

    const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
    const system32 = join(systemRoot, 'System32');
    const pathParts = [nodeRoot, pythonDir, join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), system32, systemRoot];
    const gitCmd = 'C:\\Program Files\\Git\\cmd';
    if (existsSync(gitCmd)) pathParts.push(gitCmd);
    const pathValue = pathParts.filter(Boolean).join(';');
    const childEnv = { ...env, ...(extraEnv && typeof extraEnv === 'object' ? extraEnv : {}) };
    const safe = {};
    for (const [key, value] of Object.entries(childEnv)) {
      if (key.toUpperCase() === 'PATH' || key.toUpperCase() === 'TEMP' || key.toUpperCase() === 'TMP' || key.toUpperCase() === 'TMPDIR') continue;
      safe[key] = value;
    }
    safe.PATH = pathValue;
    safe.Path = pathValue;
    safe.TEMP = tmp;
    safe.TMP = tmp;
    safe.TMPDIR = tmp;
    // Released Node 24-26 bundles libuv 1.52, whose global named-pipe names are denied inside
    // an AppContainer, so child processes with piped stdio hang before starting. No official
    // Node release has libuv 1.53 yet; always use the in-process test runner workaround.
    const nodeOptions = appContainerNodeOptions();
    if (nodeOptions) safe.NODE_OPTIONS = nodeOptions;
    else delete safe.NODE_OPTIONS;
    if (Array.isArray(pythonPath) && pythonPath.length) safe.PYTHONPATH = pythonRoots.join(';');
    safe.SystemRoot = systemRoot;
    safe.windir = systemRoot;

    const ioDir = join(dir, 'io');
    mkdirSync(ioDir, { recursive: true });
    const stdoutPath = join(ioDir, 'stdout.txt');
    const stderrPath = join(ioDir, 'stderr.txt');
    const stdinPath = join(ioDir, 'stdin.bin');
    writeFileSync(stdinPath, '');
    const { ps1 } = helperDir();
    const configPath = join(ioDir, 'job.json');

    let commandLine;
    if (readOnly) {
      const psExe = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const quoted = `$ProgressPreference = 'SilentlyContinue'; ${command}`;
      const encoded = Buffer.from(quoted, 'utf16le').toString('base64');
      commandLine = `"${psExe}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
    } else {
      commandLine = `"${join(system32, 'cmd.exe')}" /d /s /c "${command}"`;
    }
    const limitMs = Math.max(0, Math.trunc(Number(timeoutMs) || 0));

    // Node's realpathSync walks every ancestor with lstat; an AppContainer token cannot open
    // C:\ or the user's profile, so a temporary subst drive whose root is the granted mirror
    // lets Node resolve scripts and relative requires without widening any host ACL. The unit
    // is mapped last and always removed by undo(), including when the launch never starts.
      const childCwd = substDrive ? `${substDrive}:\\` : mirrorDir;
      writeFileSync(configPath, JSON.stringify({
        mode: 'run', name: CONTAINER_NAME, commandLine, cwd: childCwd, stdout: stdoutPath, stderr: stderrPath, stdin: stdinPath, timeoutMs: limitMs,
      }));
      const launch = { file: ps, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, configPath] };
      return {
        ok: true, backend: WIN_APP_CONTAINER, sid, launch, env: safe, cwd: childCwd, undo, stdinPath,
        pythonAvailable: Boolean(pythonDir), mounts,
      };
  } catch (error) {
    try { undo(); } catch { /* keep the original error */ }
    return { ok: false, error: 'sandbox_failed', reason: error?.message ?? 'AppContainer prepare failed' };
  }
}
