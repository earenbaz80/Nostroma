"""The Windows installer, run for real: it installs the command and the launcher says its name.

It needs Windows, so it skips everywhere else; `.github/workflows/windows-install.yml` runs it on
windows-latest on every change to the installer, the launchers or the Terminal. Everything else here is like the POSIX
test in test_launch_install.py: a terminal archive built from this checkout, a test-signed feed served over loopback,
and the installer from that feed. The bundled interpreter is replaced by NOSTROMA_PYTHON, so nothing is downloaded and no
package has to be installed: the launcher, `nostroma.py` and the CLI run on the standard library alone.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packaging"))

import make_local_feed as mlf  # noqa: E402

VERSION = "9.9.9"
STEM = f"nostroma-terminal-{VERSION}-windows-x86_64"


def _terminal_zip(where: Path) -> Path:
    """A windows-x86_64 terminal archive: this checkout, the two Windows launchers, and a stand-in for the bundled
    interpreter (its presence is what makes the feed call the package windows-x86_64; NOSTROMA_PYTHON replaces it)."""
    top = where / STEM
    top.mkdir(parents=True)
    for name in ("nostroma.py", "nostroma_cli", "nostroma_control", "serve"):
        src = ROOT / name
        if src.is_dir():
            shutil.copytree(src, top / name, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        else:
            shutil.copy2(src, top / name)
    (top / "bin").mkdir()
    for launcher in ("nostroma.cmd", "nostroma.ps1"):
        shutil.copy2(ROOT / "bin" / launcher, top / "bin" / launcher)
    (top / "python").mkdir()
    (top / "python" / "python.exe").write_bytes(b"the bundled interpreter is replaced by NOSTROMA_PYTHON here\n")
    (top / "VERSION").write_text(VERSION + "\n", encoding="utf-8")
    archive = where / f"{STEM}.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(top.rglob("*")):
            if path.is_file():
                zf.write(path, f"{top.name}/{path.relative_to(top).as_posix()}")
    return archive


def _powershell(script: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
                          capture_output=True, text=True, env=env, timeout=180)


def _user_path() -> str:
    done = _powershell("[Environment]::GetEnvironmentVariable('Path','User')")
    return done.stdout.strip()


def _set_user_path(value: str) -> None:
    """Put the PATH back as it was; through a file, because the value can hold a quote."""
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as handle:
        handle.write(value)
        name = handle.name
    try:
        _powershell("[Environment]::SetEnvironmentVariable('Path', (Get-Content -Raw -LiteralPath "
                    f"'{name}').Trim(), 'User')")
    finally:
        Path(name).unlink(missing_ok=True)


@unittest.skipUnless(sys.platform == "win32", "runs install.ps1, which needs Windows")
class WindowsInstaller(unittest.TestCase):
    def test_the_command_is_on_the_path_and_says_its_name(self):
        with tempfile.TemporaryDirectory(prefix="nostroma-install-") as tmp:
            work = Path(tmp)
            archive = _terminal_zip(work)
            feed = work / "feed"
            handler = partial(SimpleHTTPRequestHandler, directory=str(work))
            handler.log_message = lambda *a, **k: None                    # type: ignore[attr-defined]
            server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            url = f"http://127.0.0.1:{server.server_address[1]}/feed"
            before = _user_path()
            try:
                self.assertEqual(mlf.main(["--out", str(feed), "--terminal", str(archive),
                                           "--keys", str(work / "keys"), "--url", url]), 0)
                self.assertIn("windows-x86_64", (feed / "install-manifest.txt").read_text(encoding="utf-8"))
                data = work / "data"
                env = {**os.environ, "NOSTROMA_FEED": url, "NOSTROMA_DATA_DIR": str(data),
                       "NOSTROMA_INSTALL_TEST_TRUST": "1", "NOSTROMA_PYTHON": sys.executable,
                       "PATH": os.environ["PATH"]}
                for stale in ("NOSTROMA_NO_PATH", "NOSTROMA_UPDATE_TRUSTED_KEYS", "PYTHONPATH"):
                    env.pop(stale, None)
                done = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                                       "-File", str(feed / "install.ps1")],
                                      capture_output=True, text=True, env=env, timeout=600)
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                self.assertIn("Installed. Run: nostroma launch", done.stdout)

                bin_dir = data / "terminal" / "current" / "bin"
                nostroma = bin_dir / "nostroma.cmd"
                self.assertTrue(nostroma.is_file(), f"nostroma.cmd is missing from {bin_dir}")
                self.assertIn(str(bin_dir).lower(), _user_path().lower(), "the installer did not put bin on the PATH")
                ran = subprocess.run(["cmd", "/c", str(nostroma), "--help"], capture_output=True, text=True, env=env, timeout=180)
                self.assertEqual(ran.returncode, 0, ran.stdout + ran.stderr)
                self.assertIn("usage: nostroma", ran.stdout)
            finally:
                _set_user_path(before)                                     # leave this PC's PATH as it was
                server.shutdown()



def _installer(args, env):
    """install.ps1, from this tree, with the arguments given."""
    return subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                           str(ROOT / "packaging" / "install.ps1"), *args],
                          capture_output=True, text=True, env=env, timeout=900)


@unittest.skipUnless(sys.platform == "win32", "runs install.ps1, which needs Windows")
class WindowsInstallerVersion(unittest.TestCase):
    """install.ps1 -Version: the release it names, read from that release's own folder, and a name that is not a
    release number refused before anything is downloaded. The check in step 4 remembers that folder, which is also
    where the engine comes from."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="nostroma-version-")
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        handler = partial(SimpleHTTPRequestHandler, directory=str(self.work))
        handler.log_message = lambda *a, **k: None                    # type: ignore[attr-defined]
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_address[1]}"
        self.data = self.work / "data"
        self.components = self.work / "components"

    def release(self, version=VERSION):
        """A local, test-signed release folder for `version`, laid out the way GitHub lays a tag out."""
        folder = self.work / "releases" / "download" / ("v" + version)
        folder.mkdir(parents=True)
        self.assertEqual(mlf.main(["--out", str(folder), "--terminal", str(_terminal_zip(self.work)),
                                   "--keys", str(self.work / "keys"),
                                   "--url", f"{self.base}/releases/download/v{version}"]), 0)
        return folder

    def env(self, **more):
        env = {**os.environ, "NOSTROMA_FEED": f"{self.base}/releases/latest/download",
               "NOSTROMA_DATA_DIR": str(self.data), "NOSTROMA_COMPONENTS_DIR": str(self.components),
               "NOSTROMA_INSTALL_TEST_TRUST": "1", "NOSTROMA_PYTHON": sys.executable,
               "NOSTROMA_NO_PATH": "1", "PATH": os.environ["PATH"]}
        for stale in ("NOSTROMA_UPDATE_TRUSTED_KEYS", "NOSTROMA_VERSION", "PYTHONPATH"):
            env.pop(stale, None)
        env.update(more)
        return env

    def test_a_version_installs_that_release_from_its_own_folder(self):
        self.release()
        done = _installer(["-Version", VERSION], self.env())
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertIn(f"/releases/download/v{VERSION}", done.stdout)          # the folder it read
        self.assertIn("Installed. Run: nostroma launch", done.stdout)
        self.assertTrue((self.data / "terminal" / VERSION / "bin" / "nostroma.cmd").is_file())
        state = self.components / ".updates" / "state.json"                   # what step 4 remembered
        self.assertTrue(state.is_file(), sorted(str(p) for p in self.work.rglob("state.json")))
        self.assertEqual(json.loads(state.read_text(encoding="utf-8-sig"))["feed"]["source"],
                         f"{self.base}/releases/download/v{VERSION}")

    def test_a_version_that_is_not_a_release_number_stops_before_any_download(self):
        done = _installer(["-Version", f"{VERSION}/../x"], self.env())
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("the version must be a release number", done.stderr + done.stdout)
        self.assertNotIn("Downloading", done.stdout)
        self.assertFalse(self.data.exists())

    def test_the_piped_line_takes_the_version_from_the_environment(self):
        """`irm ... | iex` cannot pass a parameter: the same setting is $env:NOSTROMA_VERSION there."""
        latest = self.work / "releases" / "latest" / "download"
        latest.mkdir(parents=True)
        shutil.copy2(ROOT / "packaging" / "install.ps1", latest / "install.ps1")
        script = ("$env:NOSTROMA_VERSION = '%s/../x'; " % VERSION +
                  f"irm '{self.base}/releases/latest/download/install.ps1' | iex")      # the documented line
        done = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
                              capture_output=True, text=True, env=self.env(), timeout=600)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("the version must be a release number", done.stderr + done.stdout)
        self.assertNotIn("Downloading", done.stdout)

    def test_a_version_and_a_named_folder_are_refused(self):
        done = _installer(["-Version", VERSION], self.env(NOSTROMA_FEED=f"{self.base}/feed"))
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("Drop -Version", done.stderr + done.stdout)
        self.assertNotIn("Downloading", done.stdout)

    def test_the_version_named_twice_is_refused(self):
        done = _installer(["-Version", VERSION], self.env(NOSTROMA_VERSION=VERSION))
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("the version is named twice", done.stderr + done.stdout)
        self.assertFalse(self.data.exists())


if __name__ == "__main__":
    unittest.main()
