"""Spike probe: Windows AppContainer on a GitHub windows runner (no WSL2).

Temporary file for the native Windows sandbox spike. Creates a temp dir and an
AppContainer profile, runs commands inside it, and removes both at the end.
"""
import ctypes
from ctypes import wintypes as w
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
userenv = ctypes.WinDLL("userenv", use_last_error=True)

PSID = ctypes.c_void_p
SIZE_T = ctypes.c_size_t

class SID_AND_ATTRIBUTES(ctypes.Structure):
    _fields_ = [("Sid", PSID), ("Attributes", w.DWORD)]

class SECURITY_CAPABILITIES(ctypes.Structure):
    _fields_ = [("AppContainerSid", PSID), ("Capabilities", ctypes.POINTER(SID_AND_ATTRIBUTES)),
                ("CapabilityCount", w.DWORD), ("Reserved", w.DWORD)]

class STARTUPINFOW(ctypes.Structure):
    _fields_ = [("cb", w.DWORD), ("lpReserved", w.LPWSTR), ("lpDesktop", w.LPWSTR), ("lpTitle", w.LPWSTR),
                ("dwX", w.DWORD), ("dwY", w.DWORD), ("dwXSize", w.DWORD), ("dwYSize", w.DWORD),
                ("dwXCountChars", w.DWORD), ("dwYCountChars", w.DWORD), ("dwFillAttribute", w.DWORD),
                ("dwFlags", w.DWORD), ("wShowWindow", w.WORD), ("cbReserved2", w.WORD),
                ("lpReserved2", ctypes.POINTER(ctypes.c_ubyte)),
                ("hStdInput", w.HANDLE), ("hStdOutput", w.HANDLE), ("hStdError", w.HANDLE)]

class STARTUPINFOEXW(ctypes.Structure):
    _fields_ = [("StartupInfo", STARTUPINFOW), ("lpAttributeList", ctypes.c_void_p)]

class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [("hProcess", w.HANDLE), ("hThread", w.HANDLE), ("dwProcessId", w.DWORD), ("dwThreadId", w.DWORD)]

class LARGE_INTEGER(ctypes.Union):
    _fields_ = [("LowPart", w.DWORD), ("HighPart", w.LONG), ("QuadPart", ctypes.c_longlong)]

class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [("PerProcessUserTimeLimit", LARGE_INTEGER), ("PerJobUserTimeLimit", LARGE_INTEGER),
                ("LimitFlags", w.DWORD), ("MinimumWorkingSetSize", SIZE_T), ("MaximumWorkingSetSize", SIZE_T),
                ("ActiveProcessLimit", w.DWORD), ("Affinity", ctypes.c_size_t), ("PriorityClass", w.DWORD), ("SchedulingClass", w.DWORD)]

class IO_COUNTERS(ctypes.Structure):
    _fields_ = [(n, ctypes.c_ulonglong) for n in ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                 "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
    _fields_ = [("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION), ("IoInfo", IO_COUNTERS),
                ("ProcessMemoryLimit", SIZE_T), ("JobMemoryLimit", SIZE_T),
                ("PeakProcessMemoryUsed", SIZE_T), ("PeakJobMemoryUsed", SIZE_T)]

userenv.CreateAppContainerProfile.argtypes = [w.LPCWSTR, w.LPCWSTR, w.LPCWSTR, ctypes.POINTER(SID_AND_ATTRIBUTES), w.DWORD, ctypes.POINTER(PSID)]
userenv.CreateAppContainerProfile.restype = ctypes.c_long
userenv.DeriveAppContainerSidFromAppContainerName.argtypes = [w.LPCWSTR, ctypes.POINTER(PSID)]
userenv.DeriveAppContainerSidFromAppContainerName.restype = ctypes.c_long
userenv.DeleteAppContainerProfile.argtypes = [w.LPCWSTR]
userenv.DeleteAppContainerProfile.restype = ctypes.c_long
advapi32.ConvertSidToStringSidW.argtypes = [PSID, ctypes.POINTER(w.LPWSTR)]
advapi32.ConvertSidToStringSidW.restype = w.BOOL
kernel32.LocalFree.argtypes = [w.HLOCAL]
kernel32.CloseHandle.argtypes = [w.HANDLE]
kernel32.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, w.DWORD, w.DWORD, ctypes.POINTER(SIZE_T)]
kernel32.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, w.DWORD, SIZE_T, ctypes.c_void_p, SIZE_T, ctypes.c_void_p, ctypes.c_void_p]
kernel32.DeleteProcThreadAttributeList.argtypes = [ctypes.c_void_p]
kernel32.CreateProcessW.argtypes = [w.LPCWSTR, w.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, w.BOOL, w.DWORD, ctypes.c_void_p, w.LPCWSTR, ctypes.POINTER(STARTUPINFOW), ctypes.POINTER(PROCESS_INFORMATION)]
kernel32.CreateProcessW.restype = w.BOOL
kernel32.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]
kernel32.GetExitCodeProcess.argtypes = [w.HANDLE, ctypes.POINTER(w.DWORD)]
kernel32.ResumeThread.argtypes = [w.HANDLE]
kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]
kernel32.CreateJobObjectW.restype = w.HANDLE
kernel32.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
kernel32.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
kernel32.TerminateJobObject.argtypes = [w.HANDLE, w.UINT]

PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00020009
EXTENDED_STARTUPINFO_PRESENT = 0x00080000
CREATE_SUSPENDED = 0x00000004
CREATE_NO_WINDOW = 0x08000000
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
JobObjectExtendedLimitInformation = 9
INFINITE = 0xFFFFFFFF
ALREADY_EXISTS = 0x800700B7


def create_container(name):
    sid = PSID()
    hr = userenv.CreateAppContainerProfile(name, name, "Nostroma sandbox probe", None, 0, ctypes.byref(sid)) & 0xffffffff
    if hr == ALREADY_EXISTS:
        hr2 = userenv.DeriveAppContainerSidFromAppContainerName(name, ctypes.byref(sid)) & 0xffffffff
        if hr2 != 0:
            raise OSError(f"DeriveAppContainerSid failed: 0x{hr2:08X}")
    elif hr != 0:
        raise OSError(f"CreateAppContainerProfile failed: 0x{hr:08X}")
    text = w.LPWSTR()
    if not advapi32.ConvertSidToStringSidW(sid, ctypes.byref(text)):
        raise OSError("ConvertSidToStringSidW failed")
    sid_string = text.value
    kernel32.LocalFree(text)
    return sid, sid_string


def run_in_container(sid, command, cwd, timeout=30000):
    sc = SECURITY_CAPABILITIES()
    sc.AppContainerSid = sid
    size = SIZE_T(0)
    kernel32.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(size))
    attr_buf = ctypes.create_string_buffer(size.value)
    if not kernel32.InitializeProcThreadAttributeList(attr_buf, 1, 0, ctypes.byref(size)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if not kernel32.UpdateProcThreadAttribute(attr_buf, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                                                  ctypes.byref(sc), ctypes.sizeof(sc), None, None):
            raise ctypes.WinError(ctypes.get_last_error())
        siex = STARTUPINFOEXW()
        siex.StartupInfo.cb = ctypes.sizeof(STARTUPINFOEXW)
        siex.lpAttributeList = ctypes.cast(attr_buf, ctypes.c_void_p)
        pi = PROCESS_INFORMATION()
        cmdline = ctypes.create_unicode_buffer(command)
        job = kernel32.CreateJobObjectW(None, None)
        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        kernel32.SetInformationJobObject(job, JobObjectExtendedLimitInformation, ctypes.byref(info), ctypes.sizeof(info))
        flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW
        ok = kernel32.CreateProcessW(None, cmdline, None, None, False, flags, None, cwd,
                                     ctypes.cast(ctypes.byref(siex), ctypes.POINTER(STARTUPINFOW)), ctypes.byref(pi))
        if not ok:
            err = ctypes.get_last_error()
            kernel32.CloseHandle(job)
            return None, f"CreateProcess failed: {ctypes.WinError(err)}"
        kernel32.AssignProcessToJobObject(job, pi.hProcess)
        kernel32.ResumeThread(pi.hThread)
        wait = kernel32.WaitForSingleObject(pi.hProcess, timeout)
        code = w.DWORD()
        if wait == 0:
            kernel32.GetExitCodeProcess(pi.hProcess, ctypes.byref(code))
        else:
            kernel32.TerminateJobObject(job, 99)
            code.value = 99
        for handle in (pi.hThread, pi.hProcess, job):
            kernel32.CloseHandle(handle)
        return code.value, None
    finally:
        kernel32.DeleteProcThreadAttributeList(attr_buf)


def main():
    root = Path(tempfile.mkdtemp(prefix="nostroma-appc-probe-"))
    name = "Nostroma.AgentProbe.CI"
    sid = None
    try:
        mirror = root / "mirror"
        secret_dir = root / "secret"
        stage = root / "stage"
        for d in (mirror, secret_dir, stage):
            d.mkdir()
        (secret_dir / "secret.txt").write_text("TOPSECRET", encoding="utf-8")
        (root / "outside.txt").write_text("OUTSIDE", encoding="utf-8")
        sid, sid_string = create_container(name)
        print("container SID:", sid_string)
        subprocess.run(["icacls", str(mirror), "/grant", f"*{sid_string}:(OI)(CI)M", "/Q"], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        subprocess.run(["icacls", str(stage), "/grant", f"*{sid_string}:(OI)(CI)RX", "/Q"], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)

        node = shutil.which("node")
        print("node on PATH:", node)
        if node:
            shutil.copy2(node, stage / "node.exe")
            # grant RX on the copied file explicitly (stage grant covers new files only with inheritance)
            subprocess.run(["icacls", str(stage / "node.exe"), "/grant", f"*{sid_string}:RX", "/Q"], check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)

        def run(label, cmdline, expect=None):
            code, err = run_in_container(sid, cmdline, str(mirror))
            out_file = mirror / "out.txt"
            out = out_file.read_text(encoding="utf-8", errors="replace").strip() if out_file.exists() else ""
            if out_file.exists():
                out_file.unlink()
            verdict = ""
            if expect == "secret":
                verdict = "OK (blocked)" if code not in (0, None) and "TOPSECRET" not in out else "LEAK/ALLOWED"
            print(f"[{label}] exit={code} err={err} out={out[:200]!r} {verdict}")
            return code, out

        run("echo to mirror", f'cmd.exe /d /s /c "echo hello> {mirror}\\ok.txt"')
        print("  mirror ok.txt exists:", (mirror / "ok.txt").exists())
        run("read secret", f'cmd.exe /d /s /c "type {secret_dir}\\secret.txt > {mirror}\\out.txt 2>&1"', "secret")
        run("write outside", f'cmd.exe /d /s /c "echo pwned> {root}\\outside-write.txt 2>&1"')
        print("  outside-write exists:", (root / "outside-write.txt").exists())
        if node:
            run("node in place", f'cmd.exe /d /s /c ""{node}" --version > {mirror}\\out.txt 2>&1"')
            run("node staged", f'cmd.exe /d /s /c ""{stage}\\node.exe" -e "console.log(6*7)" > {mirror}\\out.txt 2>&1"')
        run("network curl", f'cmd.exe /d /s /c ""C:\\Windows\\System32\\curl.exe" -s -m 5 https://example.com > {mirror}\\out.txt 2>&1"')
    finally:
        if sid is not None:
            userenv.DeleteAppContainerProfile(name)
        shutil.rmtree(root, ignore_errors=True)
        print("temp removed:", not root.exists())


if __name__ == "__main__":
    main()
