# Publishing 0.2.17: feed and drafter packs

This is the record of the two tuned DFlash2 packs and the signed feeds for 0.2.17. The engines, Control packages,
installers and the rest of the release follow [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). Nothing here uploads
anything.

## Release state (2026-12-20)

| Fact | Value | Why it matters |
| --- | --- | --- |
| Published release | `v0.2.17`, **latest**, 31 assets (30 release files + Android APK) | https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.17 |
| Published feed | `nostroma-feed.json`, sequence **2**, key `b8b0027a10da6fb6` | above sequence 1 of `v0.2.16` |
| `latest/download` | serves `v0.2.17`; `nostroma-feed.json` is sequence 2 | the plain address works |
| `dsv41` member | **absent** (0 packages) | nothing to carry over; built with `--no-dsv41-carry` |
| `drafters` member | the `selq4` and `bf16sel` packs | 0.2.17 lists the two files for the first time |
| `nostroma-feed-linux-aarch64.json` | sequence **2**, two drafters; Linux ARM64 Control and engine still to build | the aarch64 feed has no earlier sequence |

The published feed verifies with the key in `nostroma_control/update_keys.json` (`b8b0027a10da6fb6`), the same key that
signed 0.2.17.

## The two answers

**Sequence: 2, in both feeds.** 1 was the last published value before 0.2.17; the update's downgrade guard refuses a
feed whose sequence is not higher. The aarch64 feed was never published before, so 2 could not go down either.
0.2.17 uses 2 for both.

**`--carry-dsv41`: no. Use `--no-dsv41-carry`.** The member is frozen for Nostroma 0.2.13 and earlier, and the last
published feed does not carry it: there is nothing to copy. (The command for a future release that does need it is
`--carry-dsv41 <the last nostroma-feed.json> --carry-dsv41-base
https://github.com/earenbaz80/Nostroma/releases/download/<DSV41-TAG>/`; do not use it here.)

## 1. Before the release

- The two packs, with the published names, in `RELEASE/` (the flat root), not in `RELEASE/drafters`:
  `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` (339,694,592 bytes) and
  `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` (522,458,112 bytes). Check them against
  `data/dflash2-tuned/NOTICE.md`.
- `RELEASE/drafters/` holds only the two `*.entry.json` files from `feed_tool.py pack-drafter`; those are not uploaded.
- The engines are built and signed; the Control packages and the general installer are rebuilt with the new pins first, as
  below.

### Rebuild Control and the general installer with the new pins

A Control built before `10ce359c` carries `nostroma_control/drafting.py` with the old pins: `TUNED_SHA256 =
4df2e5ab…` and `TUNED_BF16_SHA256 = 34ca17fe…` (the Windows package built on 2026-12-01 is 72,506,815 bytes).
The 0.2.17 packs are `0c0d563b…` and `4a187d5b…`. A client with that Control asks the feed for the old bytes,
`tuned_from_feed` refuses the new ones, and setup falls back to the stock drafter without a word.

Before the feed is built:

- Rebuild the three Control packages (Windows x86_64, Linux x86_64, Linux aarch64) from a commit that has the new pins
  and the feed work (`10ce359c` and `9dd725c4`). The engines and the missing ARM64 builds in `HANDOFF-LINUX-0.2.17.md`
  use `9dd725c4`: `addfe9de` is earlier and has the old pins. The tag `v0.2.17` names `fd6f6c10`, not `9dd725c4`; the
  moved tag is recorded in `docs/data/release-exceptions.json` with `built_commit` `9dd725c44760`.
  Windows and Linux x86_64 are done, both rebuilt from the current tree (`640a54a8`): the Windows package is
  `RELEASE/control/nostroma-control-0.1.62-windows-x86_64.zip`, 72,579,943 bytes, `d3e88c51…`, matching the Control
  embedded in the installer; the Linux x86_64 package is
  `RELEASE/control/nostroma-control-0.1.62-linux-x86_64.tar.gz`, 97,639,466 bytes, `b5a6f76c…`. Linux aarch64 still
  needs an arm64 box.
- The general Windows installer was rebuilt from `main` (`c3c5766d`, clean UI) and signed: 113,113,303 bytes,
  SHA-256 `4b2836cf…`, signature SHA-256 `0e8d41a6…`. The Linux AppImage was rebuilt from the same tree and signed:
  242,125,304 bytes, SHA-256 `01fb50e0…`, signature SHA-256 `68c15ca0…`. Both are published in v0.2.17. The CUDA 13
  variant is not an asset of this release; it still carries the old Control, so rebuild it only if it is published.
- If `RELEASE/control` still holds the 72,499,229-byte or 72,507,254-byte Windows package, replace it with the
  72,579,943-byte build (`d3e88c51…`).

Check the pins inside each package before building the feed:

```sh
python packaging/check_control_pins.py RELEASE/control/nostroma-control-0.1.62-windows-x86_64.zip
python packaging/check_control_pins.py RELEASE/control/nostroma-control-0.1.62-linux-x86_64.tar.gz
```

Both must print PASS for `TUNED_SHA256 = 0c0d563b…` and `TUNED_BF16_SHA256 = 4a187d5b…`. A FAIL that names
`4df2e5ab…` or `34ca17fe…` is the old package: do not build the feed with it. The format is not part of this check;
`build-feed` rejects a Windows Control packed as a `.tar.gz`.

## 2. Build both feeds

Do not start this until the Control check in section 1 passes.

Both feeds were built in `RELEASE`: `nostroma-feed.json` (sequence 2, 12 engines, two `q4_lite` shape engines, one
model `qwen4-35b-a3b`, two Control packages, app, two drafters) and `nostroma-feed-linux-aarch64.json` (sequence 2,
two drafters; its engine and Control are not built yet).
Both are published and passed `check_published_drafters.py` over HTTPS, on the pre-release URL and on
`latest/download`. The commands below rebuild them.

The key is outside the repo (on the release PC: `G:/Proyectos AI/nostroma-keys/feed-key.json`).

```sh
# shared feed: every platform except aarch64
python packaging/feed_tool.py build-feed --out RELEASE --sequence 2 --key <feed-key.json> \
    --engine RELEASE/engine --control RELEASE/control --app-json RELEASE/tauri-latest.json \
    --shapes RELEASE/shapes --models packaging \
    --drafters RELEASE/drafters --no-dsv41-carry --expires-days 365

# aarch64 feed: a separate staging folder, then its own file names
python packaging/feed_tool.py build-feed --out RELEASE/aarch64 --sequence 2 --key <feed-key.json> \
    --engine RELEASE/aarch64/engine --control RELEASE/aarch64/control \
    --drafters RELEASE/drafters --no-dsv41-carry --expires-days 365
mv RELEASE/aarch64/nostroma-feed.json     RELEASE/nostroma-feed-linux-aarch64.json
mv RELEASE/aarch64/nostroma-feed.json.sig RELEASE/nostroma-feed-linux-aarch64.json.sig
```

`RELEASE/aarch64/engine` and `RELEASE/aarch64/control` must hold only the linux-aarch64 packages: `build-feed` copies
every package it finds in them.

Both take `--drafters`: without it the DGX Spark (`sm_121`, an aarch64 tuned set) falls back to the stock pack without
a word. Both list the two entries; a client picks its own by backend (cuda/hip/metal use selq4, sycl uses bf16sel).

Check locally before uploading:

```sh
python packaging/feed_tool.py verify-feed RELEASE --pub <feed-key.pub.json>          # says "drafters 2"
python packaging/check_assets.py RELEASE/upload
python packaging/sha256sums.py RELEASE/upload
python tools/release_manifest.py --check
```

`verify-feed` on the aarch64 file directly: `python packaging/feed_tool.py verify-feed
RELEASE/nostroma-feed-linux-aarch64.json --pub <feed-key.pub.json>`.

## 3. Upload (done for v0.2.17)

`v0.2.17` is published. The 30 release files were uploaded in the order below, first as a **pre-release** so they answered on
`https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/<name>`, and `latest/download` still pointed at the
older release until the last step. The Linux ARM64 Control and engine are still to build and are not in the upload. The signed Android APK (`Nostroma-0.2.17-android-arm64.apk`) was uploaded after publication as a separate release asset.

```sh
gh release create v0.2.17 --prerelease --notes-file docs/release-notes-0.2.17.md
# then the rest of the release's assets from the checklist
```

Order matters: the bytes before the feed.

```sh
gh release upload v0.2.17 \
    RELEASE/qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack \
    RELEASE/qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack
# then everything else the checklist lists, and the two feeds last:
gh release upload v0.2.17 RELEASE/nostroma-feed.json RELEASE/nostroma-feed.json.sig \
    RELEASE/nostroma-feed-linux-aarch64.json RELEASE/nostroma-feed-linux-aarch64.json.sig
```

The packs sit flat beside `nostroma-feed.json`. A pack inside a `drafters/` folder gives 404 on the entry's URL, and
setup then falls back to the stock drafter without saying why. Do not upload `RELEASE/drafters/*.entry.json`.

## 4. Verify over HTTPS, before "latest"

```sh
python packaging/check_published_drafters.py \
    --release https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/ \
    --feed nostroma-feed.json --download G:/Temp/published-packs

python packaging/check_published_drafters.py \
    --release https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/ \
    --feed nostroma-feed-linux-aarch64.json
```

On 2026-12-20 both feeds and both drafter packs passed these checks over HTTPS. It reads the feed and its signature
over HTTPS, checks the two entries against the pins in `nostroma_control/drafting.py`,
asks each pack URL for its size, and reports which file a CUDA/HIP/Metal client and a SYCL client resolve. With
`--download` it fetches the packs and checks their SHA-256. Exit 1 means do not publish.

Also check by hand that an asset answers and not an HTML error page:

```sh
curl -sIL -o /dev/null -w '%{http_code} %{content_type} %{size_download}\n' \
    https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack
```

A 200 with `application/octet-stream` (and a `content-length` of 339694592) is right; `text/html` is the GitHub 404 page.

## 5. Publish as latest, then verify again

Done on 2026-12-20: after step 4 passed, the pre-release flag was cleared and `v0.2.17` was marked latest. GitHub
refuses latest while the release is a pre-release (`gh release edit v0.2.17 --prerelease=false`, then `gh release
edit v0.2.17 --latest`; on the page, untick "Set as a pre-release" and then "Set as the latest release"). Repeat the
check against the plain address, which is what every client uses:

```sh
python packaging/check_published_drafters.py \
    --release https://github.com/earenbaz80/Nostroma/releases/latest/download/ \
    --feed nostroma-feed.json
```

`/releases/latest` answers `v0.2.17`, and `latest/download/nostroma-feed.json` returns the sequence 2 feed.

## If something fails

- Do not mark it latest. A wrong pack or feed in a pre-release can still be replaced.
- An asset with the wrong bytes: delete it, upload the right file, upload the corrected feed again. If a client already
  accepted sequence 2, the corrected feed needs a higher sequence (3): a feed never goes down.
- The feed is uploaded last and verified first; keep that order for any fix.

## Limits

- The script checks the feed, the bytes and what a client resolves. It does not start a model. This procedure was run
  against the real v0.2.17 release on 2026-12-20: both feeds and both drafter packs passed over HTTPS, first on the
  pre-release URL and then on `latest/download`.
- The Linux ARM64 Control package and the Linux ARM64 engine are still to build on an arm64 box (checklist steps 1-3);
  they are not in the 30 release files published on v0.2.17 (which also carries the signed Android APK). All other engines are built, signed and published. The Metal and Arc
  confidences inside the packs are still the ones measured with the earlier bytes; that is a separate measurement
  (`DFLASH2-CONF-METAL-ARC.md`) and does not block the upload.
