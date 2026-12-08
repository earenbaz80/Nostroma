"""`--access lan` is an explicit opt-in, and this proves both halves of it.

The plan has to say where the server listens before anyone says yes: `--access lan` opens it on every interface, so the
plan names `0.0.0.0` and the address a peer would type. The key is the second half: the same listener, reached through
this computer's own network address (not loopback), answers 401 without a key and 200 with one.

Measured against a mock engine, so no GPU, no model and no download are involved. Without a private IPv4 address the
tests skip: this computer is the only machine the test asks about.

The guard in conftest.py refuses any address that is not loopback; this is the live test it asks for, so it sets
`NOSTROMA_TEST_ALLOW_NETWORK=1` around its own requests, which only ever go to this computer's own address.
"""
from __future__ import annotations

import contextlib
import http.client
import io
import json
import os
import shutil
import tempfile
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from nostroma_cli import cli  # noqa: E402
from nostroma_cli.launch import access  # noqa: E402
from nostroma_cli.launch import settings as S  # noqa: E402
from serve.frontend import ChatTemplate  # noqa: E402
from serve.server import ByteTokenizer, MockEngine, Service, serve  # noqa: E402

#: This computer's private IPv4 addresses; the first is the one on the default route, which is the one the plan shows.
LAN = access.lan_ips()


def status_access(row, tunnel=None):
    """The `access` block `--status --output json` prints for this row, with the tunnel mocked when one is given."""
    from nostroma_cli.launch import cmd as launch_cmd
    out = io.StringIO()
    with mock.patch.object(launch_cmd, "running_launches", lambda: [dict(row)]), \
            mock.patch.object(access, "tunnel_info", lambda name: ({"url": tunnel} if tunnel else None)):
        with contextlib.redirect_stdout(out):
            code = cli.main(["launch", "--status", "--output", "json"])
    if code != 0:
        raise AssertionError(out.getvalue())
    return json.loads(out.getvalue())["running"][0]["access"]


class BindNote(unittest.TestCase):
    """What the plan adds to the access line, and what it leaves out."""

    def test_this_computer_only_and_the_tunnel_keep_the_line_as_it_was(self):
        self.assertEqual(access.bind_note(S.LaunchSettings(access="local", port=8099)), "")
        self.assertEqual(access.bind_note(S.LaunchSettings(access="cloudflare", port=8099)), "")

    def test_a_shared_server_names_the_bind_and_the_address_a_peer_uses(self):
        note = access.bind_note(S.LaunchSettings(access="lan", port=8099))
        self.assertTrue(note.startswith(" on 0.0.0.0"), note)
        self.assertIn(f"http://{LAN[0]}:8099", note)


@unittest.skipUnless(LAN, "this computer has no private IPv4 address")
class ThePlanSaysWhereItListens(unittest.TestCase):
    def test_the_plan_names_the_bind_and_the_address_a_peer_uses(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main(["launch", "--plan", "--access", "lan", "--family", "qwen", "--model", "q2_0",
                             "--port", "8099"])
        text = out.getvalue()
        self.assertEqual(code, 0, text)
        self.assertIn("on 0.0.0.0", text)
        self.assertIn(f"http://{LAN[0]}:8099", text)
        self.assertIn("Nothing was changed.", text)

    def test_the_json_plan_carries_the_same_bind_and_peer_url(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main(["launch", "--plan", "--access", "lan", "--family", "qwen", "--model", "q2_0",
                             "--port", "8099", "--output", "json"])
        self.assertEqual(code, 0, out.getvalue())
        plan = json.loads(out.getvalue())["plan"]
        acc = plan["access"]
        self.assertEqual((acc["kind"], acc["word"], acc["host"], acc["port"]), ("lan", "My local network", "0.0.0.0", 8099))
        self.assertEqual(acc["local_url"], "http://127.0.0.1:8099")
        self.assertEqual(acc["peer_url"], f"http://{LAN[0]}:8099")
        self.assertEqual(acc["api_key"], True)                    # --access lan makes one
        self.assertEqual(plan["settings"]["api_key"], "set")      # and the key itself is never in the plan
        # the old key is untouched: everything a reader of `settings` had is still there
        self.assertEqual((plan["settings"]["access"], plan["settings"]["port"]), ("lan", 8099))


class TheStatusSaysWhereAPeerConnects(unittest.TestCase):
    """`--status` repeats the plan's block with what is serving now, so a live tunnel shows its real address."""

    ROW = {"name": "demo", "profile": "launch-demo", "state": "ready", "port": 8099,
           "url": "http://127.0.0.1:8099", "host": "127.0.0.1", "config": "/no/such/config.json"}

    def config(self, api_key):
        folder = Path(tempfile.mkdtemp(prefix="nostroma-status-"))
        self.addCleanup(shutil.rmtree, folder, ignore_errors=True)
        path = folder / "config.json"
        path.write_text(json.dumps({"api_key": api_key}), encoding="utf-8")
        return str(path)

    def status(self, row, tunnel=None):
        return status_access(row, tunnel)

    def test_a_live_tunnel_shows_its_public_address_instead_of_null(self):
        row = {**self.ROW, "config": self.config("sk-status")}
        acc = self.status(row, tunnel="https://quiet-pine.trycloudflare.com")
        self.assertEqual((acc["kind"], acc["peer_url"], acc["host"]),
                         ("cloudflare", "https://quiet-pine.trycloudflare.com", "127.0.0.1"))
        self.assertEqual((acc["local_url"], acc["api_key"]), ("http://127.0.0.1:8099", True))

    def text(self, row, tunnel=None):
        from nostroma_cli.launch import cmd as launch_cmd
        out = io.StringIO()
        with mock.patch.object(launch_cmd, "running_launches", lambda: [dict(row)]), \
                mock.patch.object(access, "tunnel_info", lambda name: ({"url": tunnel} if tunnel else None)):
            with contextlib.redirect_stdout(out):
                code = cli.main(["launch", "--status"])
        self.assertEqual(code, 0, out.getvalue())
        return out.getvalue().strip()

    def test_the_text_line_names_the_address_a_peer_uses(self):
        self.assertEqual(self.text({**self.ROW, "config": self.config("sk-status")},
                                   tunnel="https://quiet-pine.trycloudflare.com"),
                         "demo: ready at http://127.0.0.1:8099; others use https://quiet-pine.trycloudflare.com")

    def test_the_text_line_says_nothing_extra_when_only_this_computer_can_reach_it(self):
        self.assertEqual(self.text({**self.ROW, "config": self.config("none")}),
                         "demo: ready at http://127.0.0.1:8099")

    def test_a_key_turned_off_is_not_reported_as_one(self):
        acc = self.status({**self.ROW, "config": self.config("none")})
        self.assertEqual((acc["kind"], acc["peer_url"], acc["api_key"]), ("local", None, False))

    @unittest.skipUnless(LAN, "this computer has no private IPv4 address")
    def test_a_server_open_on_every_interface_names_this_computer(self):
        acc = self.status({**self.ROW, "host": "0.0.0.0"})
        self.assertEqual(acc["peer_url"], f"http://{LAN[0]}:8099")
        self.assertIn(acc["kind"], ("lan", "tailscale"))


class TheStatusRepeatsTheFlagThatLaunched(unittest.TestCase):
    """`--status` says the access the launch was started with, from its run config, not a guess from the host."""

    ROW = {"name": "demo", "profile": "launch-demo", "state": "ready", "port": 8099,
           "url": "http://127.0.0.1:8099", "config": "/no/such/config.json"}

    def run_config(self, kind):
        from nostroma_cli.launch.runner import derive_config
        from nostroma_control import tune_knobs
        cfg = derive_config({}, S.LaunchSettings(access=kind, port=8099), bool_flags=tune_knobs.BOOL_FLAGS)
        folder = Path(tempfile.mkdtemp(prefix="nostroma-flag-"))
        self.addCleanup(shutil.rmtree, folder, ignore_errors=True)
        path = folder / "config.json"
        path.write_text(json.dumps(cfg), encoding="utf-8")
        return cfg, str(path)

    def status(self, row, tunnel=None):
        return status_access(row, tunnel)

    def test_each_access_flag_is_the_one_status_reports(self):
        for kind in ("local", "lan", "cloudflare", "tailscale"):
            cfg, path = self.run_config(kind)
            if kind == "local":                             # the default is not written: the run config stays byte-identical
                self.assertNotIn("access", cfg)
            else:
                self.assertEqual(cfg["access"], kind)
            host = "127.0.0.1" if kind in ("local", "cloudflare") else "0.0.0.0"
            acc = self.status({**self.ROW, "host": host, "config": path})
            self.assertEqual((acc["kind"], acc["host"]), (kind, host), f"{kind}: {acc}")

    def test_tailscale_is_not_reported_as_the_local_network(self):
        # this computer has a private address, so inferring from the host would have said "lan" here
        _cfg, path = self.run_config("tailscale")
        self.assertTrue(LAN)
        self.assertEqual(self.status({**self.ROW, "host": "0.0.0.0", "config": path})["kind"], "tailscale")

    def test_a_run_config_without_the_flag_still_answers_from_the_host(self):
        folder = Path(tempfile.mkdtemp(prefix="nostroma-old-"))
        self.addCleanup(shutil.rmtree, folder, ignore_errors=True)
        path = folder / "config.json"
        path.write_text(json.dumps({"host": "127.0.0.1", "port": 8099}), encoding="utf-8")
        self.assertEqual(self.status({**self.ROW, "config": str(path)})["kind"], "local")


@unittest.skipUnless(LAN, "this computer has no private IPv4 address")
class TheKeyStandsBetweenTheNetworkAndTheModel(unittest.TestCase):
    """A peer reaches the server through the network address, and the key is checked there just as on loopback."""

    KEY = "sk-nostroma-lan-test-key"

    def setUp(self):
        tok = ByteTokenizer()
        self.svc = Service(MockEngine(tok, " ok", max_context=4096), tok,
                           ChatTemplate(ROOT / "serve" / "chat_template.jinja"))
        self.svc.api_key = self.KEY
        self.httpd = None
        # A live test against this computer's own address: conftest.py names this switch as the way to say so.
        self.net = mock.patch.dict(os.environ, {"NOSTROMA_TEST_ALLOW_NETWORK": "1"})
        self.net.start()
        self.addCleanup(self.net.stop)

    def tearDown(self):
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()

    def start(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.httpd = serve(self.svc, host=LAN[0], port=0)
        self.ip, self.port = self.httpd.server_address[0], self.httpd.server_address[1]

    def get(self, path, headers=None):
        c = http.client.HTTPConnection(self.ip, self.port, timeout=30)
        try:
            c.request("GET", path, headers=dict(headers or {}))
            r = c.getresponse()
            return r.status, r.read()
        finally:
            c.close()

    def test_it_really_listens_on_the_network_address(self):
        self.start()
        self.assertEqual(self.ip, LAN[0])

    def test_without_the_key_the_answer_is_401(self):
        self.start()
        code, raw = self.get("/v1/models")
        self.assertEqual(code, 401)
        self.assertIn(b"authentication_error", raw)

    def test_a_wrong_key_is_refused_too(self):
        self.start()
        code, _ = self.get("/v1/models", {"Authorization": "Bearer not-the-key"})
        self.assertEqual(code, 401)

    def test_with_the_key_the_answer_is_200(self):
        self.start()
        for headers in ({"Authorization": f"Bearer {self.KEY}"}, {"x-api-key": self.KEY}):
            code, raw = self.get("/v1/models", headers)
            self.assertEqual(code, 200, (headers, raw[:200]))
            self.assertIn(b'"data"', raw)


if __name__ == "__main__":
    unittest.main()
