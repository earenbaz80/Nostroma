"""The release app configuration: the engine travels inside every Linux/Windows installer and the updater signs."""
from __future__ import annotations

import json
import unittest
from pathlib import Path

TAURI = Path(__file__).resolve().parents[2] / "apps" / "desktop" / "src-tauri"


def load(name: str) -> dict:
    return json.loads((TAURI / name).read_text(encoding="utf-8-sig"))


def merge_patch(base, patch):
    """RFC 7396, the way `tauri build --config <file>` layers an overlay: a null removes the key."""
    if not isinstance(patch, dict):
        return patch
    out = dict(base) if isinstance(base, dict) else {}
    for key, value in patch.items():
        if value is None:
            out.pop(key, None)
        else:
            out[key] = merge_patch(out.get(key), value)
    return out


class ReleaseConfig(unittest.TestCase):
    def test_every_installer_bundles_the_engine(self):
        self.assertEqual(load("tauri.conf.json")["bundle"]["resources"]["resources/engine-bundle"], "engine-bundle")
        self.assertEqual(load("tauri.tester.conf.json")["bundle"]["resources"]["resources/engine-bundle"], "engine-bundle")   # the same place

    def test_the_release_overlay_makes_signed_updater_artifacts(self):
        self.assertIs(load("tauri.release.conf.json")["bundle"]["createUpdaterArtifacts"], True)
        self.assertIs(load("tauri.conf.json")["bundle"]["createUpdaterArtifacts"], False)       # a development build needs no private key

    def test_the_app_updater_names_our_key_and_no_endpoint(self):
        """This build publishes no app feed of its own: no endpoint, so a check has nothing to install. The key it does name is
        ours, so an endpoint set by hand can only serve artifacts signed by Nostroma."""
        conf = load("tauri.conf.json")
        upd = conf["plugins"]["updater"]
        self.assertNotIn("endpoints", upd)
        self.assertNotIn("latest.json", json.dumps(conf))
        shipped = json.loads((TAURI.parents[2] / "nostroma_control" / "update_keys.json").read_text(encoding="utf-8-sig"))
        self.assertEqual(upd["pubkey"], shipped["app_minisign_public"])

    def test_the_app_update_requires_the_version_the_artifact_was_signed_for(self):
        """CVE-2026-95625: the endpoint's response is not signed, so without this flag a crafted one pairs a newer version with an
        older, validly signed installer. The key is `requireSignedVersion`: the plugin deserialises `rename_all = camelCase`."""
        upd = load("tauri.conf.json")["plugins"]["updater"]
        self.assertIs(upd["requireSignedVersion"], True)
        self.assertNotIn("require_signed_version", upd, "the snake_case key is not the one the plugin reads")
        self.assertFalse(load("tauri.conf.json").get("plugins", {}).get("updater", {}).get("allowDowngrades"))

    def test_the_normal_installer_leaves_the_harness_out_and_an_overlay_adds_it(self):
        """The own loop is the default and the normal installer carries no harness/ folder; the browser server travels on its own."""
        full = load("tauri.conf.json")
        resources = full["bundle"]["resources"]
        self.assertNotIn("resources/harness", resources)
        self.assertEqual(resources["resources/browser-mcp"], "browser-mcp")
        with_harness = merge_patch(full, load("tauri.with-harness.conf.json"))
        self.assertEqual(with_harness["bundle"]["resources"]["resources/harness"], "harness")
        self.assertEqual(with_harness["bundle"]["resources"]["resources/browser-mcp"], "browser-mcp")
        self.assertEqual({k: v for k, v in full["bundle"].items() if k != "resources"}, {k: v for k, v in with_harness["bundle"].items() if k != "resources"})
        self.assertFalse((TAURI / "tauri.no-harness.conf.json").exists(), "the old no-harness overlay is replaced by the with-harness one")

    def test_the_update_overlay_drops_only_the_engine(self):
        """The app update (latest.json) is built with tauri.update.conf.json: the same app without engine-bundle, so one update
        fits every installer variant (CUDA 13, CUDA 12, AMD) and downloads 0 engine bytes. Engines come per card from the feed."""
        full = load("tauri.conf.json")
        update = merge_patch(full, load("tauri.update.conf.json"))
        self.assertNotIn("resources/engine-bundle", update["bundle"]["resources"])
        self.assertEqual({k: v for k, v in full["bundle"]["resources"].items() if k != "resources/engine-bundle"}, update["bundle"]["resources"])
        self.assertEqual({k: v for k, v in full["bundle"].items() if k != "resources"}, {k: v for k, v in update["bundle"].items() if k != "resources"})
        self.assertEqual(full.get("plugins", {}), update.get("plugins", {}))        # same config: it is the same app
        self.assertNotIn("endpoints", load("tauri.update.conf.json").get("plugins", {}))

    def test_one_endpoint_and_no_variant_specific_updater_config(self):
        """Three platform keys in one latest.json is the whole design; a variant-specific endpoint would give an AMD or CUDA 12 PC another variant's installer."""
        for name in ("tauri.conf.json", "tauri.release.conf.json", "tauri.tester.conf.json", "tauri.update.conf.json"):
            self.assertNotIn("{{", json.dumps(load(name).get("plugins", {})), name)


if __name__ == "__main__":
    unittest.main()
