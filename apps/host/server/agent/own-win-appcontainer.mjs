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
 * It is opt-in on this first slice: NOSTROMA_SANDBOX_BACKEND=appcontainer (or the explicit
 * `windowsBackend: 'appcontainer'` option) selects it on win32. WSL2 + bubblewrap remains the
 * default when it is available.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

    static byte[] ReadAll(string path)
    {
        if (!File.Exists(path)) return new byte[0];
        using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        using (MemoryStream ms = new MemoryStream())
        {
            fs.CopyTo(ms);
            return ms.ToArray();
        }
    }

    public static int Run(string name, string commandLine, string cwd, string outPath, string errPath)
    {
        IntPtr sid = EnsureSid(name);
        IntPtr hOut = OpenInheritable(outPath);
        IntPtr hErr = OpenInheritable(errPath);
        IntPtr attr = IntPtr.Zero;
        IntPtr scPtr = IntPtr.Zero;
        IntPtr siexPtr = IntPtr.Zero;
        IntPtr infoPtr = IntPtr.Zero;
        IntPtr cmdPtr = IntPtr.Zero;
        IntPtr job = IntPtr.Zero;
        PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
        try
        {
            UIntPtr attrSize = UIntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
            attr = Marshal.AllocHGlobal((int)attrSize.ToUInt64());
            if (!InitializeProcThreadAttributeList(attr, 1, 0, ref attrSize)) throw new Exception("InitializeProcThreadAttributeList failed");

            SECURITY_CAPABILITIES sc = new SECURITY_CAPABILITIES();
            sc.AppContainerSid = sid;
            sc.Capabilities = IntPtr.Zero;
            sc.CapabilityCount = 0;
            sc.Reserved = 0;
            int scSize = Marshal.SizeOf(typeof(SECURITY_CAPABILITIES));
            scPtr = Marshal.AllocHGlobal(scSize);
            Marshal.StructureToPtr(sc, scPtr, false);
            if (!UpdateProcThreadAttribute(attr, 0, (UIntPtr)0x00020009UL, scPtr, (UIntPtr)scSize, IntPtr.Zero, IntPtr.Zero)) throw new Exception("UpdateProcThreadAttribute failed");

            STARTUPINFOEXW siex = new STARTUPINFOEXW();
            siex.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEXW));
            siex.StartupInfo.dwFlags = 0x00000100;
            siex.StartupInfo.hStdOutput = hOut;
            siex.StartupInfo.hStdError = hErr;
            siex.lpAttributeList = attr;
            int siexSize = Marshal.SizeOf(typeof(STARTUPINFOEXW));
            siexPtr = Marshal.AllocHGlobal(siexSize);
            Marshal.StructureToPtr(siex, siexPtr, false);

            job = CreateJobObjectW(IntPtr.Zero, null);
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = 0x00002000u;
            int infoSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            infoPtr = Marshal.AllocHGlobal(infoSize);
            Marshal.StructureToPtr(info, infoPtr, false);
            SetInformationJobObject(job, 9, infoPtr, (uint)infoSize);

            cmdPtr = Marshal.StringToHGlobalUni(commandLine);
            uint flags = 0x00080000u | 0x00000004u | 0x08000000u | 0x00000400u;
            if (!CreateProcessW(null, cmdPtr, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, cwd, siexPtr, out pi))
                throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
            AssignProcessToJobObject(job, pi.hProcess);
            ResumeThread(pi.hThread);
            WaitForSingleObject(pi.hProcess, 0xFFFFFFFFu);
            uint code;
            GetExitCodeProcess(pi.hProcess, out code);
            CloseHandle(hOut); hOut = IntPtr.Zero;
            CloseHandle(hErr); hErr = IntPtr.Zero;

            byte[] outBytes = ReadAll(outPath);
            byte[] errBytes = ReadAll(errPath);
            if (outBytes.Length > 0) { Stream stdout = Console.OpenStandardOutput(); stdout.Write(outBytes, 0, outBytes.Length); stdout.Flush(); }
            if (errBytes.Length > 0) { Stream stderr = Console.OpenStandardError(); stderr.Write(errBytes, 0, errBytes.Length); stderr.Flush(); }
            return (int)code;
        }
        finally
        {
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            if (job != IntPtr.Zero) CloseHandle(job);
            if (cmdPtr != IntPtr.Zero) Marshal.FreeHGlobal(cmdPtr);
            if (infoPtr != IntPtr.Zero) Marshal.FreeHGlobal(infoPtr);
            if (siexPtr != IntPtr.Zero) Marshal.FreeHGlobal(siexPtr);
            if (scPtr != IntPtr.Zero) Marshal.FreeHGlobal(scPtr);
            if (attr != IntPtr.Zero) { DeleteProcThreadAttributeList(attr); Marshal.FreeHGlobal(attr); }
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
exit [NostromaAppContainer]::Run($config.name, $config.commandLine, $config.cwd, $config.stdout, $config.stderr)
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
  const ps1 = join(dir, 'launcher.ps1');
  let current = '';
  try { current = readFileSync(ps1, 'utf8'); } catch { /* first run */ }
  if (current !== PS_HELPER) writeFileSync(ps1, PS_HELPER);
  return { dir, ps1 };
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
    const user = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : (process.env.USERNAME || '');
    const locked = spawnSync('icacls', [base, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`, '/Q'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    if (!locked.error && locked.status === 0) writeFileSync(lock, '');
  }
  rootCache = base;
  return base;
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
      const configPath = join(dir, 'probe.json');
      const outPath = join(dir, 'sid.txt');
      try { rmSync(outPath, { force: true }); } catch { /* none */ }
      writeFileSync(configPath, JSON.stringify({ mode: 'sid', name: CONTAINER_NAME, out: outPath }));
      const probe = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, configPath], {
        encoding: 'utf8', windowsHide: true, timeout: 90_000,
      });
      let sid = '';
      try { sid = cleanOutput(readFileSync(outPath, 'utf8')); } catch { /* helper failed */ }
      backend = !probe.error && probe.status === 0 && /^S-1-15-2-\d+/.test(sid)
        ? { ok: true, kind: WIN_APP_CONTAINER, sid, version: 'AppContainer', kernel: '' }
        : { ok: false, kind: WIN_APP_CONTAINER, reason: cleanOutput(probe.stderr) || probe.error?.message || 'AppContainer probe failed' };
    }
  } catch (error) {
    backend = { ok: false, kind: WIN_APP_CONTAINER, reason: error?.message ?? 'AppContainer probe failed' };
  }
  if (backend.ok) {
    // Keep the base traversable for the container, but owned by the current user only.
    try {
      const base = windowsSandboxRoot();
      spawnSync('icacls', [base, '/grant', `*${backend.sid}:(OI)(CI)RX`, '/Q'], { windowsHide: true, timeout: 30_000 });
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

function stageToolchain(cacheRoot, name, sourceDir, version, mainExe, sid) {
  const dest = join(cacheRoot, name);
  const marker = join(dest, '.nostroma-stage.json');
  let current = null;
  try { current = JSON.parse(readFileSync(marker, 'utf8')); } catch { /* not staged yet */ }
  const valid = current && current.source === sourceDir && current.version === version && existsSync(join(dest, mainExe));
  if (!valid) {
    rmSync(dest, { recursive: true, force: true, maxRetries: 5 });
    mkdirSync(dest, { recursive: true });
    cpSync(sourceDir, dest, { recursive: true, force: true, dereference: true });
    writeFileSync(marker, JSON.stringify({ source: sourceDir, version }));
  }
  if (!grant(dest, sid, '(OI)(CI)RX')) return null;
  return dest;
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

/**
 * Prepare the launch for one native Windows AppContainer run. The caller already created the
 * mirror and copied the workspace without secrets.
 */
export function prepareWindowsAppContainer({ dir, mirror, workspace, command, env = process.env, readOnly = false, nodeModules = null }) {
  const backend = windowsAppContainerBackend('win32');
  if (!backend.ok) return { ok: false, error: 'sandbox_unsupported', reason: backend.reason };
  try {
    const sid = backend.sid;
    const mirrorDir = resolve(mirror);
    const tmp = join(dir, 'tmp');
    mkdirSync(tmp, { recursive: true });
    if (!grant(mirrorDir, sid, '(OI)(CI)M')) return { ok: false, error: 'sandbox_failed', reason: 'cannot grant the mirror to the container' };
    if (!grant(tmp, sid, '(OI)(CI)M')) return { ok: false, error: 'sandbox_failed', reason: 'cannot grant the temp folder to the container' };
    const cacheRoot = join(windowsSandboxRoot(), CACHE_DIR_NAME);
    mkdirSync(cacheRoot, { recursive: true });
    const nodeDir = stageNode(cacheRoot, sid);
    if (!nodeDir) return { ok: false, error: 'sandbox_failed', reason: 'cannot stage Node for the container' };
    const pythonDir = stagePython(cacheRoot, sid);
    if (nodeModules && existsSync(nodeModules)) grant(resolve(nodeModules), sid, '(OI)(CI)RX');

    const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
    const system32 = join(systemRoot, 'System32');
    const pathParts = [nodeDir, pythonDir, join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0'), system32, systemRoot];
    const gitCmd = 'C:\\Program Files\\Git\\cmd';
    if (existsSync(gitCmd)) pathParts.push(gitCmd);
    const pathValue = pathParts.filter(Boolean).join(';');
    const childEnv = { ...env };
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
    safe.NODE_OPTIONS = '';
    safe.SystemRoot = systemRoot;
    safe.windir = systemRoot;

    const ioDir = join(dir, 'io');
    mkdirSync(ioDir, { recursive: true });
    const stdoutPath = join(ioDir, 'stdout.txt');
    const stderrPath = join(ioDir, 'stderr.txt');
    const { ps1 } = helperDir();
    const configPath = join(ioDir, 'job.json');

    // Node's realpathSync walks every ancestor with lstat; an AppContainer token cannot open
    // C:\ or the user's profile, so a temporary subst drive whose root is the granted mirror
    // lets Node resolve scripts and relative requires without widening any host ACL.
    let substDrive = null;
    for (const letter of ['Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z']) {
      if (existsSync(`${letter}:\\`)) continue;
      const mapped = spawnSync('subst', [`${letter}:`, mirrorDir], { windowsHide: true, timeout: 15_000 });
      if (!mapped.error && mapped.status === 0) { substDrive = letter; break; }
    }
    const childCwd = substDrive ? `${substDrive}:\\` : mirrorDir;
    const undo = () => {
      if (substDrive) {
        spawnSync('subst', [`${substDrive}:`, '/D'], { windowsHide: true, timeout: 15_000 });
        substDrive = null;
      }
    };

    let commandLine;
    if (readOnly) {
      const psExe = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const encoded = Buffer.from(String(command), 'utf16le').toString('base64');
      commandLine = `"${psExe}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
    } else {
      commandLine = `"${join(system32, 'cmd.exe')}" /d /s /c "${command}"`;
    }
    writeFileSync(configPath, JSON.stringify({
      mode: 'run', name: CONTAINER_NAME, commandLine, cwd: childCwd, stdout: stdoutPath, stderr: stderrPath,
    }));
    const ps = powershellPath();
    const launch = { file: ps, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, configPath] };
    return {
      ok: true, backend: WIN_APP_CONTAINER, sid, launch, env: safe, cwd: childCwd, undo,
    };
  } catch (error) {
    return { ok: false, error: 'sandbox_failed', reason: error?.message ?? 'AppContainer prepare failed' };
  }
}
