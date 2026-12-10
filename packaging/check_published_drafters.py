"""Check a published release's signed feed and its DFlash2 packs over HTTPS (release tool, not shipped).

    python packaging/check_published_drafters.py \
        --release https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/ \
        --feed nostroma-feed.json --pub nostroma_control/update_keys.json [--download DIR]

It reads the feed and its signature from the release (the bytes a client gets), checks the two tuned entries against
the pins in nostroma_control/drafting.py, asks each pack's URL for its size (HEAD), and reports which file a CUDA / HIP /
Metal client and a SYCL client resolve. With --download it fetches the packs and checks their SHA-256 too. Nothing is
uploaded and no default changes. Exit 1 on any failure.

For the aarch64 feed: --feed nostroma-feed-linux-aarch64.json.
"""
import argparse
import os
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from nostroma_control import drafting, drafting_fetch, feed as feedmod, signing, transfer  # noqa: E402


def head(url: str) -> tuple[int, int | None, str]:
    """(status, Content-Length, where it landed): a HEAD request through GitHub's redirect, like a download's first hop."""
    req = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(req, timeout=45) as resp:
        length = resp.headers.get("Content-Length")
        return resp.status, int(length) if length and length.isdigit() else None, resp.geturl()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--release", required=True, help="the release folder, e.g. .../releases/download/v0.2.17/ or .../releases/latest/download/")
    ap.add_argument("--feed", default="nostroma-feed.json", help="the feed file in that folder (nostroma-feed-linux-aarch64.json for aarch64)")
    ap.add_argument("--pub", default=str(ROOT / "nostroma_control" / "update_keys.json"), help="the trusted key file")
    ap.add_argument("--download", type=Path, default=None, help="fetch the packs into this folder and check their SHA-256")
    args = ap.parse_args()

    release = args.release.rstrip("/") + "/"
    url = release + args.feed
    fails = 0

    def check(name: str, ok: bool, detail: str = "") -> None:
        nonlocal fails
        print(("PASS " if ok else "FAIL ") + name + ((": " + detail) if detail else ""))
        if not ok:
            fails += 1

    try:
        loaded = feedmod.fetch(url, signing.load_trusted_keys(args.pub, environ={}))
    except Exception as exc:  # noqa: BLE001 - any unreadable feed is the answer
        print(f"FAIL {url}: {exc}")
        return 1
    check(f"{args.feed}: the signed feed reads", True, f"sequence {loaded.sequence}, key {loaded.key_id}")
    check("the sequence is 2 or more", loaded.sequence >= 2, str(loaded.sequence))

    entries = {d.name: d for d in loaded.drafters}
    for variant in (None, "bf16sel"):
        pin = drafting.tuned_pack(variant)
        entry = entries.get(pin.name)
        if entry is None:
            check(f"{pin.name}: entry present", False, "the feed lists no such entry (built without --drafters, or an older feed)")
            continue
        check(f"{pin.name}: entry present", True)
        check(f"{pin.name}: size and SHA-256 are the pins", (entry.size, entry.sha256) == (pin.size, pin.sha256),
              f"{entry.size} / {entry.sha256[:12]}")
        try:
            status, length, _where = head(loaded.url(entry.url))
        except Exception as exc:  # noqa: BLE001 - an unreachable asset is the answer
            check(f"{pin.name}: HEAD {loaded.url(entry.url)}", False, str(exc))
            continue
        check(f"{pin.name}: the asset answers 200", status == 200, str(status))
        check(f"{pin.name}: the asset reports {pin.size} bytes", length == pin.size, str(length))

    with tempfile.TemporaryDirectory(prefix="nostroma-published-") as work:
        for backend, variant in (("cuda", None), ("hip", None), ("metal", None), ("sycl", "bf16sel")):
            got = drafting_fetch.tuned_from_feed(feed=url, backend=backend, variant=variant, components=work)
            pin = drafting.tuned_pack(variant)
            detail = str(got)[:110] if got else "no entry the feed can use for this backend (not listed, or other bytes than the pins)"
            check(f"the feed points a {backend} client at {pin.name}", got is not None, detail)

    if args.download:
        args.download.mkdir(parents=True, exist_ok=True)
        for variant in (None, "bf16sel"):
            pin = drafting.tuned_pack(variant)
            entry = entries.get(pin.name)
            if entry is None:
                continue
            out = args.download / pin.name
            try:
                transfer.download(loaded.url(entry.url), out.with_name(out.name + ".part"), size=pin.size, sha256=pin.sha256,
                                  what=pin.name)
                os.replace(out.with_name(out.name + ".part"), out)
                check(f"{pin.name}: downloaded and hashed", True, str(out.stat().st_size) + " bytes")
            except Exception as exc:  # noqa: BLE001 - a failed download is the answer
                check(f"{pin.name}: downloaded and hashed", False, str(exc))

    print(f"\n{args.feed}: {'all checks pass' if not fails else f'{fails} FAIL'}")
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
