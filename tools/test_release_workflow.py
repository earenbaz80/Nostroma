#!/usr/bin/env python3
"""The release workflow is one platform at a time and never creates a release.

Run it directly:

    python tools/test_release_workflow.py
"""
from __future__ import annotations

import json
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
        self.assertIn("windows-shape-engine", self.needs("feed"))
        self.assertIn("linux-shape-engine", self.needs("feed"))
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
        self.assertIn("release/nostroma-engine-*", runs[check])
        self.assertIn("release/nostroma-q4-lite-*", runs[check])
        self.assertIn("release-check/shapes", runs[check])
        self.assertLess(runs[check].index("release/nostroma-q4-lite-*"), runs[check].index("check_release_hygiene.py"))

    def test_linux_engine_build_records_its_commit_in_build_json(self):
        script = (ROOT / "packaging" / "build_cuda_linux.sh").read_text(encoding="utf-8")
        self.assertIn('commit=${COMMIT:-$(git rev-parse HEAD 2>/dev/null || true)}', script)
        self.assertIn('commit12=$(printf \'%.12s\' "$commit")', script)
        self.assertIn(r'\"commit\": \"$commit12\"', script)

    def test_the_draft_needs_every_job_that_builds_an_asset(self):
        condition = str(self.jobs["release-artifacts"].get("if", ""))
        for job in ("windows", "linux", "windows-engine", "linux-engine", "windows-shape-engine", "linux-shape-engine"):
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

    def test_shape_engines_and_the_qwen4_model_are_activated_in_the_feed(self):
        for job, runner in (("windows-shape-engine", ["self-hosted", "windows", "cuda-13"]),
                            ("linux-shape-engine", ["self-hosted", "linux", "cuda-13"])):
            with self.subTest(job=job):
                self.assertEqual(self.needs(job), ["prepare"])
                self.assertEqual(self.jobs[job]["runs-on"], runner)
                self.assertEqual(str(self.jobs[job].get("env", {}).get("SHAPE")), "q4_lite")
                runs = "\n".join(str(step.get("run", "")) for step in self.steps(job))
                self.assertIn("build_cuda_windows.py cuda13" if "windows" in job else "packaging/build_cuda_linux.sh", runs)
                upload = next(step for step in self.steps(job)
                              if str(step.get("uses", "")) == "actions/upload-artifact@v4")
                self.assertTrue(str(upload.get("with", {}).get("name", "")).endswith("-shape"))
        feed_steps = self.steps("feed")
        runs = "\n".join(str(step.get("run", "")) for step in feed_steps)
        self.assertIn("pattern: \"*-shape\"", self.text)
        self.assertIn("pack-engine \"$folder\" --out release/shapes", runs)
        self.assertIn("release/shapes/*.tar.gz", self.text)
        build_feed = next(str(step.get("run", "")) for step in feed_steps if "build-feed" in str(step.get("run", "")))
        self.assertIn("--shapes release/shapes", build_feed)
        self.assertIn("--models packaging", build_feed)
        entry = json.loads((ROOT / "packaging" / "qwen4-35b-a3b.entry.json").read_text(encoding="utf-8-sig"))
        self.assertEqual(entry["family"], "qwen4exp_q4_lite")
        manifest = json.loads((ROOT / "docs" / "data" / "release.json").read_text(encoding="utf-8-sig"))
        version = manifest["engine_version"]
        for platform in ("windows-x86_64", "linux-x86_64"):
            self.assertIn(f"nostroma-q4-lite-{version}-{platform}-cuda-cuda13.tar.gz", manifest["assets"])

    def test_the_curated_gguf_catalog_is_exported_and_put_in_the_feed(self):
        feed_steps = self.steps("feed")
        build = next(str(step.get("run", "")) for step in feed_steps if "build-feed" in str(step.get("run", "")))
        export = "packaging/gguf_catalog_tool.py export-feed release/gguf-models"
        self.assertIn(export, build)
        self.assertIn("--gguf-models release/gguf-models", build)
        self.assertLess(build.index(export), build.index("build-feed --out release"),
                        "the entries are exported before the feed is built")

    def test_linux_shape_build_carries_the_control_version_as_min_runtime(self):
        script = (ROOT / "packaging" / "build_cuda_linux.sh").read_text(encoding="utf-8")
        self.assertIn("ver=$(sed -n", script)
        self.assertIn("CMakeLists.txt | head -1)", script)
        self.assertIn('min_runtime=""', script)
        self.assertIn('[ -z "${SHAPE:-}" ] || min_runtime="--min-runtime $ver"', script)
        self.assertIn('$shape_pkg $min_runtime', script)

    def test_the_draft_is_only_made_for_a_bundle_that_was_assembled(self):
        self.assertIn("release-artifacts", self.needs("draft-release"))
        self.assertIn("release-bundle", self.text)
        self.assertIn("needs.release-artifacts.result == 'success'", self.jobs["draft-release"]["if"])


if __name__ == "__main__":
    unittest.main()
