#!/usr/bin/env python3
"""The release workflow is one platform at a time and never creates a release.

Run it directly:

    python tools/test_release_workflow.py
"""
from __future__ import annotations

import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"


class ReleaseWorkflowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.text = WORKFLOW.read_text(encoding="utf-8")
        cls.data = yaml.safe_load(cls.text)
        cls.jobs = cls.data["jobs"]

    def needs(self, job: str) -> list[str]:
        value = self.jobs[job].get("needs", [])
        return [value] if isinstance(value, str) else list(value)

    def steps(self, job: str) -> list[dict]:
        return self.jobs[job].get("steps", [])

    def uses(self, job: str) -> list[str]:
        return [str(step.get("uses", "")) for step in self.steps(job)]

    def test_the_workflow_is_valid_yaml_and_manual_only(self):
        # PyYAML reads the bare YAML key `on` as the boolean True.
        trigger = self.data.get("on") or self.data.get(True)
        self.assertIn("workflow_dispatch", trigger)
        self.assertEqual(self.data.get("permissions", {}).get("contents"), "read")
        self.assertIn("tag", trigger["workflow_dispatch"]["inputs"])
        self.assertTrue(trigger["workflow_dispatch"]["inputs"]["tag"]["required"])

    def test_windows_and_linux_build_their_own_installer_and_upload_it(self):
        for job, platform, bundle in (("windows", "windows-2022", "nsis"),
                                      ("linux", "ubuntu-24.04", "appimage")):
            with self.subTest(job=job):
                self.assertEqual(self.jobs[job]["runs-on"], platform)
                self.assertEqual(self.needs(job), ["prepare"], "the platform jobs never wait for each other")
                self.assertIn("actions/upload-artifact@v4", self.uses(job))
                run = "\n".join(str(step.get("run", "")) for step in self.steps(job))
                self.assertIn("tauri build --bundles " + bundle, run)

    def test_linux_can_still_run_when_windows_fails(self):
        self.assertNotIn("windows", self.needs("linux"))
        self.assertNotIn("linux", self.needs("windows"))
        self.assertNotIn("if", self.jobs["linux"], "Linux has no condition on Windows")

    def test_the_feed_is_written_by_the_same_run_from_both_platforms(self):
        self.assertTrue({"windows", "linux"}.issubset(self.needs("feed")))
        self.assertIn("windows-engine", self.needs("feed"))
        self.assertIn("linux-engine", self.needs("feed"))
        self.assertIn("always()", str(self.jobs["feed"].get("if", "")))
        run = "\n".join(str(step.get("run", "")) for step in self.steps("feed"))
        self.assertIn("build-feed", run)
        self.assertIn("verify-feed", run)
        self.assertIn("packaging/install.sh", self.text)
        self.assertIn("packaging/install.ps1", self.text)

    def test_the_workflow_only_creates_a_new_draft_release(self):
        self.assertIn("gh release create \"$TAG\" release/* --draft", self.text)
        self.assertIn("--verify-tag", self.text)
        self.assertIn("--json isDraft --jq .isDraft", self.text)
        for forbidden in ("gh release edit", "gh release upload", "--clobber", "--latest",
                          "--draft=false", "softprops/action-gh-release"):
            self.assertNotIn(forbidden, self.text)
        self.assertGreaterEqual(self.text.count("actions/upload-artifact@v4"), 5)

    def test_write_permission_is_only_in_the_draft_release_job(self):
        self.assertEqual(self.data.get("permissions", {}).get("contents"), "read")
        for job, data in self.jobs.items():
            with self.subTest(job=job):
                permissions = {**(self.data.get("permissions") or {}), **(data.get("permissions") or {})}
                self.assertEqual(permissions.get("contents"),
                                 "write" if job == "draft-release" else "read")

    def test_an_existing_release_is_refused_before_it_can_be_edited(self):
        run = "\n".join(str(step.get("run", "")) for step in self.steps("draft-release"))
        self.assertIn("gh release view", run)
        self.assertIn("already exists", run)
        self.assertLess(run.index("already exists"), run.index("gh release create"),
                        "the existing release is refused before any write")
        self.assertIn("never publishes or edits an existing release", run)
        self.assertIn("--draft", run)

    def test_the_bundle_is_assembled_from_a_checkout_and_checked_against_the_tag(self):
        steps = self.steps("release-artifacts")
        uses = [str(step.get("uses", "")) for step in steps]
        self.assertIn("actions/checkout@v4", uses, "the bundle is assembled from a checkout")
        self.assertIn("actions/setup-python@v5", uses, "the bundle step runs Python")
        runs = [str(step.get("run", "")) for step in steps]
        check = next(i for i, text in enumerate(runs) if "check_release_hygiene.py" in text)
        self.assertLess(next(i for i, text in enumerate(runs) if "sha256sums.py" in text), check,
                        "the tag is checked once the bundle exists")
        self.assertLess(check, next(i for i, step in enumerate(steps)
                                    if str(step.get("uses", "")) == "actions/upload-artifact@v4"),
                        "the tag is checked before the bundle is offered")
        self.assertIn('--tag "$TAG"', runs[check])
        self.assertIn("--release-dir release-check", runs[check])

    def test_the_draft_needs_every_job_that_builds_an_asset(self):
        condition = str(self.jobs["release-artifacts"].get("if", ""))
        for job in ("windows", "linux", "windows-engine", "linux-engine"):
            with self.subTest(job=job):
                self.assertIn("needs.%s.result == 'success'" % job, condition,
                              "a failed %s job stops the draft" % job)
        self.assertIn("needs.prepare.result == 'success'", condition)
        self.assertIn("always()", condition, "the condition still overrides the failed needs")
        self.assertIn("The draft is all or nothing", self.text,
                      "the header states the one rule the condition applies")
        self.assertIn("release-artifacts", self.needs("draft-release"))

    def test_a_bundle_without_an_engine_package_is_not_uploaded(self):
        steps = self.steps("release-artifacts")
        check = next(step for step in steps
                     if "check_release_hygiene.py" in str(step.get("run", "")))
        run = str(check["run"])
        self.assertIn('if [ "$found" = 0 ]', run)
        self.assertIn("No engine package in this bundle", run)
        refusal = run[run.index("No engine package in this bundle"):]
        self.assertIn("exit 1", refusal, "a bundle with no engine package stops the upload")
        self.assertNotIn("exit 0", run, "nothing here lets the upload go on")
        upload = next(i for i, step in enumerate(steps)
                      if str(step.get("uses", "")) == "actions/upload-artifact@v4")
        self.assertLess(steps.index(check), upload, "the refusal comes before the bundle is offered")

    def test_the_draft_is_only_made_for_a_bundle_that_was_assembled(self):
        self.assertIn("release-artifacts", self.needs("draft-release"))
        self.assertIn("release-bundle", self.text)
        self.assertIn("needs.release-artifacts.result == 'success'", self.jobs["draft-release"]["if"])


if __name__ == "__main__":
    unittest.main()
