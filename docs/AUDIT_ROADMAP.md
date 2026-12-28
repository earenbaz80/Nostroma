# Audit roadmap

What the repository audit still has open, item by item, with the command that proves each one. This page exists so
nobody has to ask "what is pending?" — the answer is here, and re-running one command updates it.

The audit has two parts. **The security scan** is `tools/audit_pending.py`: four groups of checks (the app updater and
`CVE-2026-95625`, the Dockerfiles, the host's binds and Origin and API keys, and archive extraction). **The UI
campaign** is a separate list of interface requirements from October 2026, kept in
[apps/host/docs/BACKLOG.md](../apps/host/docs/BACKLOG.md). They are tracked apart because they fail differently.

## Refresh it

```sh
python tools/audit_pending.py                  # the scan; exit 1 when any check is FALLA
python tools/audit_pending.py --selftest       # the scan's own test; 16/16 on Windows, see T3
python tools/audit_pending.py --json audit.json  # the same rows, to compare two runs
```

The scan's own test, `--selftest`, builds a fake project and checks the verdicts. It reports **16 of 16** on this
Windows machine since 28 November 2026: two sub-checks compared `devimg/Dockerfile` and `docker/Dockerfile` against
the `devimg\Dockerfile` that `rel()` prints here, so the development-image row and the unpinned `ARG BASE=ubuntu` were
never found. The controls normalise separators before comparing now (T3); what they assert is unchanged, so a
published image carrying the same `# audit: root-ok` line is still a FALLA. The fifteenth control is T2's: an overlay
that turns the signing flag off has to be the file the row blames. The sixteenth is the dynamic pass's own probe: a
member named `../../x` has to land outside the destination and be named by the row, which the probe could not see
while it listed fixed names under `base/` (the destination sat in `base/run/d1/d2`).

`--json` is the way to compare two runs. Worktrees of git checked out inside the repository (`.worktree-0161` and the
like) are skipped now, so the rows are no longer doubled (T1).

## State on 27 December 2026

> **Measured on:** a Windows machine, `main` at `eae00c61` (after PR #29), Python 3.15.2, `python tools/audit_pending.py`: 26 checks — 22 OK, **0 FALLA**, 2 AVISO, 2 INFO, exit 0, and `--selftest` 16/16. PR #29 makes the member-loop row count `tools/verify_shape_package.py:72`: its loop checks every member with `resolve()` and `is_relative_to()`, which the scan now recognizes.

The two AVISO rows are the declared-root SYCL development Dockerfiles (A4), kept visible by design; the two INFO rows are the WebSocket check and the Python floor (A5). The `bucles manuales` row reads `sin bucles sin validar; 7 validan cada miembro antes de escribir`. No item in the table below is open; the security scan has no FALLA.

**Agent sandbox scope (separate from this scan, updated 2026-12-27):** the repository audit is separate from the own-agent command sandbox. The kernel sandbox is supported on Linux with bubblewrap and on Windows with WSL2 + bubblewrap. On native Windows without WSL2 + bubblewrap, the own agent selects the AppContainer backend (`win-appcontainer`) automatically; WSL2 + bubblewrap stays preferred when present, and `NOSTROMA_SANDBOX_BACKEND=appcontainer` or `windowsBackend: 'appcontainer'` forces AppContainer. AppContainer covers Node, Python, canonical shell checks and read-only PowerShell commands with a disposable mirror and no network; unsupported ecosystems still fail closed with `sandbox_unsupported`. macOS stays out of kernel sandbox scope and commands that need a kernel sandbox fail closed with `sandbox_unsupported` (direct Node commands and canonical Node checks keep the Node permission fallback on Node 25+). Known AppContainer limit: Node 24 and 26 bundle libuv 1.52.1, which names child stdio and IPC pipes under the global `\\.\pipe\uv` namespace; AppContainer only permits `\\.\pipe\LOCAL`, so `child_process` with `stdio: 'pipe'` or `'ipc'` hangs. No official Node release ships libuv 1.53 yet; Node backports #66282 and #68591 are open as of 2026-12-27. Issue #34 is closed as not planned on 2026-12-28, and the backend keeps the `--test-isolation=none` workaround. The backend runs `node --test` with `--test-isolation=none` via `NODE_OPTIONS`, and tests that spawn children use `stdio: 'ignore'` or `'inherit'`. PR #33 merged in `main` as `25a323fe` (squash of `ef0e266b`). Measured locally: `own-sandbox-windows.test.mjs` 6/6 pass (26.2 s; Windows 10.0.26200, Node v26.13.0), including automatic selection with a failing fake `wsl.exe`. CI on `windows-2022` without WSL2 (`sandbox-windows.yml` run 52169913820, job 161322360711): 107 tests, 81 pass, 0 fail, 26 skip (124.8 s); cold staging on a clean `windows-2022` runner (run 52176678795): 43.4 s for the first command and 291.2 MB in 8,148 files. Issue #32 is closed; issue #34 is closed as not planned (2026-12-28) for the Node 24/26 pipe and IPC limit, and the `--test-isolation=none` workaround stays. Details: `docs/AGENT_AUDIT.md`, `docs/AGENT_ROADMAP.md`.

## State on 30 November 2026

> **Measured on:** a Windows machine, this checkout at commit `2f6c2535` (`nostroma-journal-order`, clean working tree)
> on 30 November 2026, with `tools/audit_pending.py` as committed there, no GPU and no network install involved:
> 26 checks — 22 OK, **0 FALLA**, 2 AVISO, 2 INFO, exit code 0, and `--selftest` 16/16. Two interpreters were
> measured apart, because the extraction rows judge the interpreter, not the app: **Python 3.15.2** (the `python` on
> the PATH here), the one this re-run used, and **Python 3.12.15**, the one the app carries under
> `apps/desktop/src-tauri/resources/control/python/`, last measured on 28 November.

**On 3.15.2: 26 checks — 22 OK, 0 FALLA, 2 AVISO, 2 INFO. Exit code 0**, and `--selftest` 16/16. **On the shipped
3.12.15: 26 checks — 21 OK, 0 FALLA, 3 AVISO, 2 INFO. Exit code 0**, and `--selftest` 16/16. Each run's own last
line reads `resumen: 26 comprobaciones, 0 FALLA, 2 AVISO` and `resumen: 26 comprobaciones, 0 FALLA, 3 AVISO`
respectively. The third aviso is the one that matters: on 3.12 the row `dyn: tar sin filter` reads
`excepción=-; escapó: run/evil-traversal.txt`, so a member named `../../x` leaves the destination on the runtime the
app carries; on 3.15 the same row reads `OutsideDestinationError; escapó: ninguno`. The two avisos both runs share
are the SYCL toolboxes that declare why they run as root (A4) — by design, so the row stays visible; the
informational ones are the WebSocket row (no `WebSocketServer` in the host) and the Python floor, which now declares
3.10 (A5).

What is already fine, so it is not re-litigated: `tauri-plugin-updater` 2.14.0 is outside the affected range
(2.0.0–2.12.0), `minisign-verify` 0.3.0 rejects non-canonical signatures, update endpoints are HTTPS-only, the
published images drop privileges (`USER ${APP_UID}:${APP_GID}` in the root and `docker/` Dockerfiles) and pin their
bases by digest, all 54 listeners name a host, CORS has no wildcard, the `Host` header is validated
(`apps/host/server/index.mjs:27`) and API keys are compared with `timingSafeEqual`. No tar extraction is unprotected:
12 pass `filter=` and 2 more are covered by an `extraction_filter` assignment or the `hasattr` guard (A2).

## The items

Status values: **open** (nobody has started), **decision** (needs a choice before code), **tool** (the fix belongs in
`tools/audit_pending.py`, not in the product), **done** (with the date).

| Id | Severity | Item | Status |
| --- | --- | --- | --- |
| A1 | high | The update mitigation `requireSignedVersion` was not configured, and no config file carried the updater block at all | done 26 Nov 2026: flag on, no endpoint by decision |
| A2 | high (signal) | The one FALLA is two `extractall()` calls in vendored code inside the bundled Python | done 26 Nov 2026 |
| A3 | high (signal) | "Manual member loops" reports the project's own path checks as suspicious | done 26 Nov 2026 |
| A4 | medium | Two development Dockerfiles pull their base image without a digest | done 26 Nov 2026 |
| A5 | low | The Python floor is not declared anywhere | done 26 Nov 2026 |
| A6 | low | A bundled skill page links to six `references/*.md` pages the repository does not carry | done 26 Nov 2026 |
| T1 | medium | The scan reads worktrees inside the checkout and duplicates rows | done 26 Nov 2026 |
| T2 | medium | The scan reads only the first `tauri.conf.json` it finds | done 26 Nov 2026 |
| T3 | low | The scan's self-test fails on Windows on path separators | done 26 Nov 2026 |
| B1 | — | The UI backlog is a second, larger list | see its page |

### A1 — `requireSignedVersion` (high, config done, self-update stays off)

The flag closes a downgrade: the update endpoint's response is fetched over TLS but is not itself signed, so without
it a crafted response pairs a higher version with the URL and signature of an older, genuinely signed build.
`tauri-plugin-updater` 2.14.0 has it (default `false`) and reads the key as **`requireSignedVersion`**: the config
struct deserialises with `rename_all = "camelCase"` and the alias `require-signed-version`. The scan looked for
`require_signed_version`, which the plugin never reads, so that row could not pass however the file was written.

**Where the two values come from (measured 26 November 2026).** No config file ever carried a `plugins.updater`
block: the release build is `tauri build --config src-tauri/tauri.update.conf.json`, and that overlay only removes
`bundle.resources."resources/engine-bundle"`. So the shipped binary had no pubkey and no endpoint, and
`src/updater.rs` supplies the endpoint at runtime from `NOSTROMA_UPDATE_APP_ENDPOINT` (loopback or https) — with
`APP_UPDATES_OFF` returning "off" when it is unset. The pubkey existed only in `nostroma_control/update_keys.json`
as `app_minisign_public`, which `packaging/feed_tool.py:_default_app_pubkey()` reads as a fallback.

**Done 26 November 2026:** `tauri.conf.json` names `plugins.updater.pubkey` (the `app_minisign_public` value) and
`requireSignedVersion: true`, and deliberately names **no endpoints** — 0.2.15 removed the app feed because the old
endpoint was another product's `latest.json`. With no endpoint, `app.updater()` has nothing to check and the
`APP_UPDATES_OFF` gate is unchanged; with our key named, an endpoint set by hand can only serve artifacts signed by
Nostroma. The scan reads the camelCase key now, and `tests/terminal/test_release_config.py` asserts both the flag and
that no endpoint appears.

**Decision, 26 November 2026: the app keeps no self-update.** `endpoints` stays unnamed on purpose.

- **What the app cannot do: update itself.** Both paths refuse. Tauri's updater has no endpoint (`APP_UPDATES_OFF` in
  `src/updater.rs` answers "off") and Settings' Update Nostroma is refused in
  `apps/host/server/native-control.mjs:896` with the same message, so the step cannot fetch another product's app
  installer or Control package — the defect 0.2.15 closed.
- **What a user does instead:** download the installer from the release page, or run `nostroma update --app` in the
  Terminal. That path is the trusted one: it reads the `app` member of the signed feed and checks the installer's
  minisign signature itself against `app_minisign_public` (`nostroma_control/updater.py:1605`).
- **Why not publish an endpoint:** a Tauri feed's response is fetched over TLS but is not signed, so
  `requireSignedVersion` constrains which artifact a version resolves to, it does not authenticate the URL list.
  The signed feed already carries the same two installers, and Control verifies them by signature. A `latest.json`
  would add a second channel for the same bytes with a weaker story.
- **The price, stated plainly:** a person who never opens a Terminal updates by hand.
- **`--app-version` is kept anyway.** Installers are still signed with `--app-version <version>`
  (`docs/RELEASE_CHECKLIST.md`, `packaging/UPDATES.md`), because this build refuses a signature that does not carry the
  version. Signing that way now means turning the endpoint on later is one `endpoints` array plus a published
  `latest.json`, with nothing to re-sign: the installers released from here on are already bound to their version.
- The decision is enforced, not just written: `tests/terminal/test_release_config.py` asserts that `endpoints` is
  absent while `requireSignedVersion` is true.

- Verify: `python tools/audit_pending.py` row 1 reads OK; `python -m pytest tests/terminal/test_release_config.py
  tests/terminal/test_update_feed.py`.

### A2 — the FALLA is vendored code (high as a signal, tool)

Both files the scan flags ship inside the app's bundled Python 3.12
(`apps/desktop/src-tauri/resources/control/python/`, `python312.dll`):

- `pip/_vendor/distlib/util.py:1307` is **safe and misread**: the file assigns `archive.extraction_filter` before
  calling `extractall(dest_dir)` with no argument. The scan only looks at the call's arguments.
- `pygments/lexers/_php_builtins.py:3304` is a **maintainer script** that downloads the PHP manual to regenerate a
  table, and falls back to a bare `extractall()` only when the interpreter has no `filter`.

The dynamic rows ("dyn: …") were measured on both interpreters on 28 November 2026: 3.15 refuses traversal by
default (`OutsideDestinationError`), and the **shipped** 3.12 has no such default, so the same probe escapes there
(`escapó: run/evil-traversal.txt`) and the row is an AVISO. Those rows on 3.15 do not clear the app.

- Done when: the scan recognises an `extraction_filter` assignment (and the project's `safe_extract`) and the audit
  exits 0, or the bundled `site-packages` is excluded with the reason recorded in the tool.
- Verify: `python tools/audit_pending.py` exit 0; `python tools/audit_pending.py --selftest` no worse than the 16/16
  in T3.
- **Done 26 November 2026.** The scan now counts a tar call as protected when the object has `extraction_filter`
  assigned before the call (distlib) or when the `hasattr(..., 'extraction_filter')` guard sits within the seven lines
  above it (pygments' fallback). The row reads "0 tar sin filter: ninguna".

### A3 — the member loops are the validation (high as a signal, tool)

`nostroma_control/components.py:299`, `:318`, `:355` and `apps/desktop/scripts/stage-control.py:64` walk
`getmembers()` / `namelist()` **to check** that each member resolves inside the destination before extracting. The
scan flags any such loop. Same fix as A2: teach it the pattern, or accept the row with a recorded reason.

- **Done 26 November 2026.** A member loop is reported only when it writes to disk *and* does not check each name —
  either through a helper whose name says so (`_check_member_within`, `is_within_directory`) or inline with
  `resolve()` plus a containment test. A loop that only classifies members, and any loop in a test file, is not a
  manual extraction. The row lists 6 loops that validate and none that do not.

### A4 — two development images without a digest (medium, done)

`sycl/tools/Dockerfile:10` and `sycl/tools/Dockerfile.unitrace:8`. Both are interactive toolboxes that are not
published, and both declare why they keep root with `# audit: root-ok — …`; the root exception is not the item. The
digest is: without `@sha256:` the same tag can pull different bits tomorrow.

- Done when: both `FROM` lines carry a digest (`FROM image@sha256:…`), including the `ARG`-driven one.
- Verify: `python tools/audit_pending.py` rows 2, both reading OK.
- **Done 26 November 2026.** The dev image starts from
  `ghcr.io/snailium/llama.cpp-sycl-intel-b70/llama-sycl-b70:stable@sha256:f040fa36…a598ce`, the digest the tag
  resolved to that day, read from the registry's manifest index (a multi-arch index, so each machine still gets its
  platform's manifest; `docker buildx imagetools inspect <ref>` prints it again). `Dockerfile.unitrace` cannot cite the
  `nostroma-sycl-dev` tag — a locally built image has no registry digest to write — so it takes the same pinned base
  through `ARG SYCL_BASE` and repeats the dev image's `RUN`, which leaves the profiling image's content unchanged.
  Both digest rows read OK; the two rows still shown are the declared root, and they stay on purpose.

### A5 — no declared Python floor (low, done)

Neither `setup.py` (`python_requires`) nor a root `pyproject.toml` (`requires-python`) declared one, while the app
bundles 3.12 and this machine runs 3.15: the 3.10 floor lived only in prose (`docs/MAC.md`, `docs/MCP_SERVER.md`).
`setup.py` is not a setuptools script — it is the one-click installer — so `python_requires=` there would have been a
string nothing reads.

- Done when: the floor is declared once and the audit row prints it.
- Verify: `python tools/audit_pending.py` row 4, "mínimo de Python".
- **Done 26 November 2026.** `setup.py:67` refuses an interpreter below 3.10 after the standard library imports and
  before the first import of the project (`raise SystemExit` with the documented wording, and where macOS gets its
  pinned 3.12), and the scan reads that guard when a tree carries no packaging metadata. Row 4 now prints
  `declarado: 3.10+ (guarda en setup.py) (setup.py:67);
  intérprete actual 3.15.2` and stays INFO. The refusal branch is exercised by
  `tools/test_setup_python_floor.py`, which runs setup.py's body in a child whose `sys.version_info` is faked (a
  named tuple, as CPython's is): 3.9 and 3.8 are refused with the message and no traceback, a project import that
  happened before the guard would fail the test on its own, and 3.10 itself passes. Limits: that is a simulated
  version, not a real old interpreter, and nothing else was measured on one; `tests/terminal` keeps its own 3.11
  floor from AGENTS.md, and `tools/test_setup_choices.py` (59 tests) runs green with the guard in place.
- **The 3.10 floor itself, checked 26 November 2026.** `nostroma_control`, `nostroma_cli`, `serve`, `setup.py` and
  `nostroma.py` (271 files) all parse with the 3.10 grammar; none of the 4,178 f-string literals uses a 3.12 form
  (same quote or a backslash inside the braces); and no 3.11+ API appears (`tomllib`, `TaskGroup`, `StrEnum`,
  `datetime.UTC`, `typing.Self`, atomic or possessive regex). The version-dependent spots are guarded:
  `tarfile.data_filter` behind `hasattr` (`setup.py:5330`), `sys.version_info < (3, 12)` in
  `nostroma_control/netpolicy.py:412`, and `fromisoformat` either with `Z` replaced by `+00:00`
  (`nostroma_control/feed.py:310`) or inside `except ValueError`. That part is static analysis.
- **The same floor on real interpreters, 26 November 2026.** On CPython 3.10.11 (python.org embeddable) and 3.10.15
  (python-build-standalone `20241016`, the same kind of build this repository pins for the terminal archive; the
  latest release no longer carries 3.10) `setup.py`'s body imports the whole project, `--selftest` reported 15/15 then
  (15 controls), `tools/test_setup_choices.py` passes its 59 tests, and the full scan exits 0 with 26 checks and
  0 FALLA. Both were measured again on 28 November 2026: 3.10.15 reports 16/16 and 26 checks with 3 AVISO, the same
  as the shipped 3.12.15; 3.10.11 reports 15/15 with exit 0 and the same 26 checks with 3 AVISO, because
  `tarfile`'s `filter=` arrived in 3.10.12: the `fully_trusted` control and the `filter='data'` row
  say they were not attempted, instead of counting a control that interpreter cannot run or an OK that never
  happened. On CPython 3.9.13 the same file prints the refusal and
  exits 1 with no traceback, so the guarded branch is measured too. What stays simulated is the unit test itself:
  `tools/test_setup_python_floor.py` fakes `sys.version_info` (a named tuple, as CPython's is) so any interpreter can
  exercise that branch in CI. Two things only 3.10 showed: the scan's selftest died on `→` because a Windows console
  is not UTF-8 before 3.15, fixed 26 November 2026 by reconfiguring the streams with `errors="replace"` and measured
  again on 3.10.11 without `PYTHONUTF8=1` (15/15 then — 16/16 on 3.10.15 and 15/15 on 3.10.11 today, the arrow
  printed as `?`); and `tarfile`'s `filter=` raises `TypeError` up to 3.10.11, since it arrived in 3.10.12 — which is
  why `setup.py` and the audit's probe ask `hasattr(tarfile, "data_filter")` first, and why the probe reports
  those two `filter=` rows as not attempted instead of an empty OK.

- **CI now runs that self-test on a real 3.10, 28 November 2026.** The `floor` job in `.github/workflows/check.yml`
  runs `python tools/audit_pending.py --selftest` on two legs, `runs-on: ubuntu-24.04`, matrix
  `['3.10', '3.10.11']`, `timeout-minutes: 15` and `fail-fast: false`, with no `pip` step because the self-test
  imports the standard library only. The pinned leg is 3.10.11 and not the newest 3.10: it is the last build
  before `tarfile`'s `filter=` (3.10.12), which is the build the `hasattr` gate exists for, so the job holds the
  case that was untested until now (15/15 there, 16/16 on 3.10.15). `ubuntu-24.04` rather than `ubuntu-latest`
  because `ubuntu-latest` is 26.04 now and its `actions/python-versions` manifest carries only the newest three
  3.10 patches (3.10.20 to 3.10.22), where `3.10.11` would not resolve; 24.04's manifest has 3.10 builds from
  3.10.4 up, so both legs resolve there. Times measured here: `--selftest` takes 0.21 s on 3.10.11, 0.26 s on
  3.12.15 and 0.23 s on 3.15.2, and in CI the `Audit selftest` step of the 3.12 jobs spends under a second on
  Linux and 1 s on Windows (per-second step timestamps). Both legs have since run on a GitHub runner: run
  46235540008 (29 November 2026) finished `/ 3.10` in 15 s and `/ 3.10.11` in 17 s, the 3.10.11 log reads
  `selftest: 15/15 correctas` with the `fully_trusted` control reported as OK, and the unpinned leg resolved
  to 3.10.22 and reads 16/16. Limits: the job runs `--selftest` only, not the full scan.

### A6 — the skill page links to files that are not here (low, done)

`apps/host/src/assets/skills/reverse-engineer-anything.md` is the only file under `apps/host/src/assets/skills/`, and
it pointed at six pages under `references/` that the repository does not carry anywhere: the skill ships as one file
here. `tools/check_links.py --anchors` reported 7 broken local links, all of them in this page, at the lines it had
before the fix: 24 (`references/connection-and-recovery.md`), 147 and 202
(`references/javascript-applications.md`), 200 (`references/native-and-artifacts.md`), 204
(`references/android-applications.md`), 206 (`references/runtime-observation.md`) and 208
(`references/evidence-workflows.md`). Two were "read this first" pointers (24 and 147) and the rest the reference list
at the end (200–208), so the page read on its own; the reader simply had nowhere to go. The other 114 pages checked
out.

- Done when: `python tools/check_links.py --anchors` reports 0 broken local links, either by adding the six pages or by
  turning those pointers into text that does not link.
- Verify: `python tools/check_links.py --anchors` — 121 pages, all local links resolve.
- **Done 26 November 2026**, by naming instead of linking. The six pages are upstream REA text that this tree never
  carried, so writing them here would be inventing a third party's document; the two inline pointers now read "the
  connection and recovery notes (upstream `references/…`, not shipped in this bundle)" and the closing list says that
  once, above the five names as code spans. The page reads the same and the command prints "all local links resolve".

### T1 — worktrees inside the checkout (medium, tool)

`.worktree-0161` is a registered worktree (`git worktree list`), so every Dockerfile, config and source file it
holds is scanned a second time. It inflated this run from 27 rows to 33 and made the `require_signed_version` row
name the copy instead of the working tree.

- Done when: `.worktree*` (or every directory listed by `git worktree list` except the root) is skipped, with a
  self-test case that a worktree inside the fixture is ignored.
- Verify: `python tools/audit_pending.py` says 26 rows on this checkout.
- **Done 26 November 2026.** `walk()` prunes any child directory whose `.git` is a file, which is what a linked
  worktree (and a submodule) has. The run went from 33 rows to 25, and every evidence path is the working tree's. The
  worktree itself was removed the same day — it had no uncommitted or untracked files, its only ignored entries were
  `__pycache__` folders, and its commit `7ace127d` is already in `nostroma-env-names` — so `git worktree list` now
  prints one line. The guard stays for the next worktree.

### T2 — only the first `tauri.conf.json` is read (medium, done)

`check_updater` took `confs[0]` from a walk, so with four configs in `apps/desktop/src-tauri/` the verdict depended on
walk order. The updater settings, if they move, will live in `tauri.release.conf.json` or `tauri.update.conf.json`.

- Done when: every config under `src-tauri/` is read and the row names the file that decides the value.
- **Done 26 November 2026.** The scan collects the base and every `tauri.*.conf.json` beside it, resolves each updater
  key the way `tauri build --config` stacks the files (RFC 7396: the later layer wins, a `null` removes the key) and
  reports the location of the layer that decided. Row 1 now reads
  `apps/desktop/src-tauri/tauri.conf.json:19 activado; 4 configs y 3 overlay(s)`. In the self-test fixture, where an
  overlay sets `requireSignedVersion: false`, the same row moves to `tauri.update.conf.json:4` and turns into an
  AVISO — that is the file the row blames. Two overlays setting one key to different values get their own
  `overlays en desacuerdo` row, because there no single file decides. With more than one `src-tauri` directory it
  walks each of them, labels the rows with the directory (`require_signed_version (apps/b/src-tauri)`) and the
  `varios tauri.conf.json` row lists exactly the directories it went through, instead of claiming to read all of them
  while using the first. `--selftest` covers both sides (16/16).

### T3 — the self-test assumes POSIX paths (low, done)

`--selftest` reported 12 of 14 on Windows. The two that failed were the Dockerfile sub-checks: they searched the row
details for `devimg/Dockerfile` and `docker/Dockerfile`, and `rel()` printed `devimg\Dockerfile` there, so the
development-image row and the unpinned `ARG BASE=ubuntu` were never found. The scan's verdicts for the real repository
were unaffected.

- Done when: the self-test compares separators portably (normalise with `os.sep` or replace `\\` with `/`) and prints
  **14/14 on Windows**.
- Verify: `python tools/audit_pending.py --selftest` exit 0.
- **Done 26 November 2026.** `posix()` in the tool turns a detail's separators into `/`, and the three comparisons that
  read a path (`devimg/Dockerfile`, `docker/Dockerfile` and the `ARG BASE=ubuntu` row) go through it. What they assert
  is unchanged: the development image must still read `AVISO · media` with its `-u $(id -u)` reason, and both published
  images must still read `FALLA · alta` with the same `root-ok` line. The self-test prints **14/14** here and the
  repository scan is unchanged (26 checks, 0 FALLA, 2 AVISO, exit 0).

## Second track: the UI backlog

[apps/host/docs/BACKLOG.md](../apps/host/docs/BACKLOG.md) holds the interface requirements from the October 2026
campaign that were not done or not shown to be done: **11 open** and **18 to check**, plus the note that **80 of that
campaign's 177 findings** stayed "optional, not scheduled" (all low priority, ids in
[history/apps/host/audit-fixes/FINDING-STATUS.md](../history/apps/host/audit-fixes/FINDING-STATUS.md)). Those counts
are from that page, not from this scan; it is the page to edit when one of them closes.

## Keeping this page true

1. Re-run the scan before changing a status. A row is only **done** when the command prints OK for it.
2. Update the "State on" date and the checkout hash in the same edit as the table.
3. One line per item. If an item needs a design decision, write the decision in the item and leave it **decision**.
4. Do not add an item without the command that shows it. Static reading is marked as such, like `tauri.conf.json`
   above.
