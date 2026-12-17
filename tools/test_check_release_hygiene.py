"""The release tag and remote hygiene check, on throw-away git repositories."""
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_release_hygiene as ch  # noqa: E402

TAG = "v0.2.16"
PACKAGE = "nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz"
SHAPE_PACKAGE = "nostroma-q4-lite-0.1.62-windows-x86_64-cuda-cuda13.tar.gz"
REAL = "https://github.com/earenbaz80/Nostroma.git"


def run(cwd, *args):
    subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True)


def commit(cwd, text):
    (cwd / "file.txt").write_text(text, encoding="utf-8")
    run(cwd, "add", "file.txt")
    subprocess.run(["git", "-C", str(cwd), "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                    "commit", "-q", "-m", text], check=True, capture_output=True, text=True)


def rev(cwd, ref="HEAD"):
    return subprocess.run(["git", "-C", str(cwd), "rev-parse", ref], check=True, capture_output=True,
                          text=True).stdout.strip()


def engine(repo, built, name=PACKAGE):
    folder = repo / "RELEASE" / "engine"
    folder.mkdir(parents=True, exist_ok=True)
    data = json.dumps({"version": "0.1.62", "commit": built}).encode("utf-8")
    with tarfile.open(folder / name, "w:gz") as archive:
        member = tarfile.TarInfo("nostroma-engine/BUILD.json")
        member.size = len(data)
        archive.addfile(member, io.BytesIO(data))


def shape(repo, built=None, name=SHAPE_PACKAGE):
    folder = repo / "RELEASE" / "shapes"
    folder.mkdir(parents=True, exist_ok=True)
    data = json.dumps({"version": "0.1.62", **({"commit": built} if built is not None else {})}).encode("utf-8")
    with tarfile.open(folder / name, "w:gz") as archive:
        member = tarfile.TarInfo("nostroma-q4-lite/BUILD.json")
        member.size = len(data)
        archive.addfile(member, io.BytesIO(data))


def remote(repo, name, url):
    run(repo, "remote", "add", name, url)


def record(repo, entries):
    folder = repo / "docs" / "data"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "release-exceptions.json").write_text(json.dumps({"moved_tags": entries}),
                                                    encoding="utf-8")


def repository(root):
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    commit(root, "one")
    return root


class ReleaseHygiene(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = repository(Path(self.tmp.name) / "repo")

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_matching_tag_build_and_remote_pass(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        self.assertEqual(ch.check(self.repo, TAG, self.repo / "RELEASE"), [])

    def test_a_moved_tag_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, "0123456789ab")
        remote(self.repo, "github", REAL)
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("was built from 0123456789ab", problems)
        self.assertIn("tag v0.2.16 names " + head, problems)

    def test_a_fork_remote_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "origin", "https://github.com/someone/Nostroma.git")
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("remote origin names https://github.com/someone/Nostroma.git", problems)

    def test_an_extra_remote_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        remote(self.repo, "upstream", "git@github.com:earenbaz80/Nostroma.git")
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("the clone has 2 remote(s)", problems)

    def test_a_push_address_to_another_repository_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        run(self.repo, "remote", "set-url", "--push", "github", "https://github.com/someone/Nostroma.git")
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("remote github names https://github.com/someone/Nostroma.git", problems)

    def test_an_ssh_address_is_the_same_repository(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", "git@github.com:earenbaz80/Nostroma.git")
        self.assertEqual(ch.check(self.repo, TAG, self.repo / "RELEASE"), [])

    def test_a_missing_build_metadata_is_reported(self):
        run(self.repo, "tag", TAG)
        remote(self.repo, "github", REAL)
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("RELEASE is not a folder", problems)

    def test_an_explicit_built_commit_needs_no_release_folder(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        remote(self.repo, "github", REAL)
        self.assertEqual(ch.check(self.repo, TAG, self.repo / "missing", head), [])

    def test_two_packages_with_different_commits_are_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        engine(self.repo, "0123456789ab", "nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz")
        remote(self.repo, "github", REAL)
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("different built commits", problems)

    def test_a_shape_package_with_the_same_commit_passes(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        shape(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        self.assertEqual(ch.check(self.repo, TAG, self.repo / "RELEASE"), [])

    def test_a_shape_package_with_another_commit_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        shape(self.repo, "0123456789ab")
        remote(self.repo, "github", REAL)
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("different built commits", problems)
        self.assertIn("nostroma-q4-lite-0.1.62-windows-x86_64-cuda-cuda13.tar.gz was built from 0123456789ab", problems)

    def test_a_shape_package_without_a_commit_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        shape(self.repo)
        remote(self.repo, "github", REAL)
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("nostroma-q4-lite-0.1.62-windows-x86_64-cuda-cuda13.tar.gz has no commit", problems)

    def test_a_missing_tag_is_reported(self):
        head = rev(self.repo)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("tag v0.2.16 does not exist", problems)

    def test_the_check_never_writes_a_tag_or_a_remote(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, "0123456789ab")
        remote(self.repo, "github", REAL)
        before_tag = rev(self.repo, "refs/tags/" + TAG)
        before_remotes = subprocess.run(["git", "-C", str(self.repo), "remote", "-v"], check=True,
                                        capture_output=True, text=True).stdout
        ch.check(self.repo, TAG, self.repo / "RELEASE")
        self.assertEqual(rev(self.repo, "refs/tags/" + TAG), before_tag)
        self.assertEqual(subprocess.run(["git", "-C", str(self.repo), "remote", "-v"], check=True,
                                       capture_output=True, text=True).stdout, before_remotes)
        self.assertEqual(rev(self.repo), head)


    def test_a_recorded_moved_tag_passes_with_a_note(self):
        run(self.repo, "tag", TAG)
        engine(self.repo, "8153ce5ef476")
        remote(self.repo, "github", REAL)
        record(self.repo, [{"tag": TAG, "built_commit": "8153ce5ef476"}])
        notes = []
        self.assertEqual(ch.check(self.repo, TAG, self.repo / "RELEASE", notes=notes), [])
        self.assertTrue(any("8153ce5ef476" in note for note in notes), notes)

    def test_a_recorded_moved_tag_is_refused_when_no_record_is_read(self):
        run(self.repo, "tag", TAG)
        engine(self.repo, "8153ce5ef476")
        remote(self.repo, "github", REAL)
        record(self.repo, [{"tag": TAG, "built_commit": "8153ce5ef476"}])
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE", exceptions=False))
        self.assertIn("was built from 8153ce5ef476", problems)

    def test_a_recorded_tag_with_another_built_commit_is_still_reported(self):
        run(self.repo, "tag", TAG)
        engine(self.repo, "8153ce5ef476")
        engine(self.repo, "0123456789ab", "nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz")
        remote(self.repo, "github", REAL)
        record(self.repo, [{"tag": TAG, "built_commit": "8153ce5ef476"}])
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("was built from 0123456789ab", problems)
        self.assertNotIn("was built from 8153ce5ef476", problems)

    def test_a_record_for_another_tag_is_still_reported(self):
        run(self.repo, "tag", TAG)
        engine(self.repo, "8153ce5ef476")
        remote(self.repo, "github", REAL)
        record(self.repo, [{"tag": "v0.2.17", "built_commit": "8153ce5ef476"}])
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("was built from 8153ce5ef476", problems)

    def test_a_record_that_no_longer_applies_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        record(self.repo, [{"tag": TAG, "built_commit": "8153ce5ef476"}])
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("no package of this release is", problems)

    def test_a_record_that_cannot_be_read_is_reported(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        folder = self.repo / "docs" / "data"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "release-exceptions.json").write_text("{not json", encoding="utf-8")
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("could not be read", problems)

    def test_a_recorded_entry_needs_a_commit(self):
        head = rev(self.repo)
        run(self.repo, "tag", TAG)
        engine(self.repo, head[:12])
        remote(self.repo, "github", REAL)
        record(self.repo, [{"tag": TAG, "built_commit": "not-a-commit"}])
        problems = "\n".join(ch.check(self.repo, TAG, self.repo / "RELEASE"))
        self.assertIn("needs a tag and a built_commit", problems)


if __name__ == "__main__":
    unittest.main()
