# Roadmap after 0.2.16

What follows the 0.2.16 pre-release, idea by idea, in the order it was proposed: from the one that pays first to the
one that needs the most work. This page is a plan, not a promise: **16 of the 18 items are done, 1 is blocked and 1
is open**, and no date is attached to the rest.

Each item says what it is, why it is worth doing, what is true today (with the numbers that were measured), and what
done looks like. A number is only written where it was measured, and it says what it was measured on. Where nothing
was measured, the item says so.

> **State of the release this page starts from:** 0.2.16, release id `465260162`, published as a pre-release on
> 1 December 2026 with 10 assets. The installer is `Nostroma-0.2.16-windows-x64-setup.exe` (112,064,846 B), the
> Terminal script is `install.ps1` (14,651 B) and the feed is `nostroma-feed.json` (2,760 B). The three URLs of the
> tag answered 302 and then 200 when they were fetched by hand, and `releases/latest/download/...` answered 404,
> which is what a pre-release does. The measurements below come from one RTX 5060 Ti with 16 GB.

| # | Item | Status |
| --- | --- | --- |
| 1 | Check the published page with a script | done |
| 2 | Release notes and the checklist from the release's own files | done |
| 3 | Measure the two CUDA packages alike, and build CUDA 12 for sm_120 | open |
| 4 | `install.ps1 -Version` | done |
| 5 | The audit to zero | done |
| 6 | The keys the host ignores | done |
| 7 | Preheat the first prompt | open |
| 8 | 0.2.17, one platform at a time | done |
| 9 | Let the app tune the expert cache | done |
| 10 | A table for the card in front of you | done |
| 11 | Speed tables from saved runs | done |
| 12 | Tag and remote hygiene | done |
| 13 | A first run that shows the agent working | done |
| 14 | A diff, and the files you choose | done |
| 15 | The project's own instructions | done |
| 16 | A project's settings | done |
| 17 | `nostroma code` | done (`185ffb4e`) |
| 18 | The host's own file, split | done |

The next item to work is 3, and 7 after it. Item 18 is done: `server/workspaces.mjs` holds the list, the chat
folder, the preview origin and git, and the audit's commit runs its read-only git calls through the same table and
parser as the Manual gate. `add` and `commit` stay outside that read-only table. Items 8, 10, 11 and 12 are done:
the release workflow builds and uploads each platform, the card-fit and speed tables are generated, and the tag and
remote checks are read-only. Item 3 no longer waits on the toolchain: a clean environment builds `native_mmvq.cu`, and
a CUDA 12.9 build now has sm_120 code of its own, so what is left is a CUDA 13.5 package and the like-for-like
measurement. Item 7 still waits for the comparison that item 3 would have made.

## 1. Check the published page with a script

The checklist ends with installing from the published page, and that step has never been done: the installer was
only checked against `HEAD`. The URLs were fetched by hand once. They will rot, and the page nobody opens is the
first thing a new person opens.

Done when one script fetches every URL the checklist names, knows which must answer and which must not (today
`releases/latest` is a pre-release, so its URLs must answer 404), and exits 1 when a file is missing or has the
wrong size.

## 2. Release notes and the checklist from the release's own files

The numbers in the notes and in the checklist are typed by hand and checked afterwards with
`python tools/release_manifest.py --check`, which reads `ok (0.2.16, engine 0.1.62)`. A typed number can disagree
with the release until someone runs the check.

Done when the notes and the checklist rows are written from the release itself (the manifest and the feed that the
upload produced), so that re-running them writes the same page, and a page that disagrees with the release fails a
check.

## 3. Measure the two CUDA packages alike, and build CUDA 12 for sm_120

The CUDA 12/CUDA 13 pair is not valid on this machine. The only head-to-head so far is not one. On one RTX 5060 Ti,
CUDA 13 wrote 128 tokens at 37.89 and 28.95 tokens a second, with the first token at 3.4 and 4.9 s from a warm
file cache. CUDA 12 wrote the same 128 tokens at 30.17 and 22.92, with the first token at 20.3 and 20.2 s from a
cold one. The CUDA 13 runs drafted windows of up to 4 tokens and the CUDA 12 runs up to 8, and the cache was warm
in one set and cold in the other, so neither the speed nor the first token can be read as a difference between the
packages.

The CUDA 12 package of that head-to-head also carries no build for this card: it is built for the 60 to 89 list, and
this card is sm_120, so it runs through PTX. The 12.9 package from 5 December has sm_120 code of its own (below).

The exact warm-up, prefill and three-repetition procedure, with the `cudart64_12.dll` and `cached_tokens` checks, is in
[CUDA_PAIR_PROTOCOL.md](CUDA_PAIR_PROTOCOL.md).

**The `0xC0000028` was not the toolchain (5 December 2026).** The failure was not a property of the flags or the
source. `native_mmvq.cu` failed in four builds that started at 12:30, 12:47, 13:07 and 13:22 on 4 December, two with
CUDA 13.0 and two with 13.5, and `iq_kernels.cu` failed once in the 12:47 build. A four-architecture build of the same
source compiled `native_mmvq.cu` later that day (`build-win-cuda13`, `native_mmvq.obj` of 48,438,734 B at 15:07). Step
0 of this item then compiled that one file with the command from the failed build, one variable at a time: the clean
environment (219 s), the full PATH (230 s), without the `C:\Temp` stubs (222 s), with CUDA 13.5 in the PATH (215 s),
all four architectures (816 s) and without `-ccbin` (334 s). `iq_kernels.cu` compiled on sm_120 in 123 s, and four
files at four architectures in parallel wrote their four objects, `native_mmvq.obj` of 48,432,818 B among them. A
`%TEMP%` on C: with 148 MB free fails cleanly instead: `nvFatBin error: empty input` on sm_120 and `ptxas fatal:
Internal error: writing file` with four architectures.

The crash came with the disk full: the log says `Could not write crash dump file: There is not enough space on the
disk`. So `cicc` failed in its own error path. That exact status was not seen again, so the trigger stays unconfirmed.
C: had 148 MB free when this was measured the next day, and 7.1 GB after cleaning; `TMP`/`TEMP` point to `G:\Temp`.

What is left: a CUDA 13.5 package of the fixed commit, and the pair measured on Linux with both shared. The CUDA 12
build for sm_120 (12.9
with `ARCHS="60;61;70;75;80;86;89;120"` and `NOSTROMA_EXPERIMENTAL_SM60=ON`) finished with `EXIT:0` in 2 h 24 min
(05:55:57 to 08:20:15 on 2026-12-05), with `BUILD_JOBS=2`, `TMP`/`TEMP` on `G:\Temp` and CUDA 12.9.41. Its package
`out-engine-win-cuda12-sm120/0.1.62-windows-x86_64-cuda-cuda12` carries `cudart64_12.dll` (580,608 B), and `BUILD.json`
names the eight archs `[60,61,70,75,80,86,89,120]`, `ptx: true`, CUDA `12.9` and commit `e1ade95d21f9`. `--verify`
passes (6 files, manifest sha256 `ce677c12…`) and `packaging/binary_deps.py` finds every imported library bundled. No engine was
started and no prompt was sent, so this is a build, not a measurement.

The host compiler check `Host compiler targets unsupported OS` stops three attempts, and only one is Visual Studio 18:
`cleanpath3` (13.0) and `manualenv` (13.5) were configured with the `C:\Temp` Visual Studio 2022 stubs, and
`vs18-sdk3` took Visual Studio 18. CUDA 13.5.37 is installed and builds were started with it, but no package was
made with it. The CUDA 13 package of commit `e1ade95d21f987691e0a9b3621430a0d269471d1` is 13.0
(`out-engine-win-cuda13-sm120-vs2022-cleanpath5/0.1.62-windows-x86_64-cuda-cuda13`): `BUILD.json` names
`archs: [120]` and `ptx: true`, and its engine imports only `cublas64_13.dll`, `KERNEL32.dll` and `ADVAPI32.dll`, so
it links the runtime statically, the CMake default (the track passes no `-DNOSTROMA_EXPERIMENTAL_SM60`, which only the
CUDA 12.9 one does), and the package carries no `cudart64_13.dll`. The check reads no cudart in its import table and no
cudart module loaded (the table cannot tell static from hybrid), and the CUDA 12 package as shared with its own
`cudart64_12.dll`, so the runtime check no longer stops either package. The comment in
`cmake/backends/cuda.cmake` says a 12.8 engine crashed on long prompts on these cards (#220, #224) and to use CUDA
13.0 or newer, so an sm_120 pickup from 12.9 is for testing, not the release engine. No measurement of the pair was
made. Nothing in this item is validated.

Done when, on Linux, both packages run the same prompt with the same drafted window and the same cache state with the
shared runtime (`NOSTROMA_CUDA_RUNTIME_SHARED=1`), when the CUDA 12 build has an sm_120 build of its own, and when the
check reads both as shared (`libcudart.so.13` and `libcudart.so.12`, each loaded from its own package). On Windows the
two packages cannot be measured alike: the CUDA 13 engine carries the runtime inside and the CUDA 12 package loads its
own `cudart64_12.dll`, so there the pair is only an optional ranking of the two shipped packages, and it does not
decide the release.

## 4. `install.ps1 -Version`

The script has no parameter: it installs whatever release the feed names. 0.2.16 is a pre-release, so the one-line
install has to name the tag, and a release that turns out bad has no way back to a version that worked.

Done when the script takes a version, installs that release and its engine, and `-Version` unset still installs the
latest one.

## 5. The audit to zero

`npm run audit` in `apps/host` exits 0 today and its report is green: every rule it scans, every class a
component uses and every `var(--ns-*)` it finds resolve. The parser was what was wrong: it read each declaration
only up to the next `;`, so the last declaration of every rule — the one before the rule's `}` — was never read.
Reading it found 60 unchecked declarations, 18 of them false from the old parser and 42 real ones behind the
recorded ceilings, which stand at 57 for `annotation-fixes.css`, 33 for `model-run.css` (from 42) and 59 for
`onboarding.css` (from 67), with the values the system supplies. `model-run.css` then measured 0 once the rules
no component renders were dropped, so its ceiling came off and the sheet is strict; the seven ceilings that
remain are recorded debt that may only come down.

Done when it exits 0, and when the ceilings are recorded debt that never grows.

## 6. The keys the host ignores

A start now names the keys it does not know in the job's log, once, and none of them holds the start back: a key
in a model's `env` with the `NOSTROMA_` prefix twice, with the model's file and line; and a key a model's file or
`native-host.json` holds that the host does not know, with the nearest name when there is one.

Done when a start names a key the host does not know, with the file it came from. The words are checked by
`tests/run-config-start-warnings.test.mjs` and `tests/native-settings-unread.test.mjs`.

## 7. Preheat the first prompt

The first prompt waits for the model to be read. The model was read from the SSD at about 3.02 GiB a second on this
machine, and the first token took 20.3 and 20.2 s from a cold file cache against 3.4 and 4.9 s warm, but those two
sets come from different packages (CUDA 12 cold, CUDA 13 warm), so no one has measured one package warm and cold yet.
Item 3 has to come first for the size of the gain to be known.

Done when opening a conversation reads the model, or sends one small prompt, before the reader types, and the first
real prompt is measured again on the same card.

## 8. 0.2.17, one platform at a time

**Done:** `.github/workflows/release.yml` builds and checks the Windows and Linux installers in separate jobs,
uploads their Control packages and the CUDA engine packages, writes and verifies the signed feed in the same run,
and puts the bundle into a draft release for the owner to review. Linux does not wait for Windows, and the draft is
never published by the workflow. The draft needs the four jobs that build an asset, both installers and both engines,
since a draft that misses one cannot be installed on that platform or that card: a run that loses one is rerun, not
drafted. No run has been executed on GitHub Actions yet.

## 9. Let the app tune the expert cache

The expert cache is one block unless `vram_elastic` is on, and even then nothing resizes on its own: the segments move
only when asked. Someone has to choose the setting.

Done when the app reads what the card has, tries a setting, measures it and keeps the better one, opt-in by default,
with the trial and its numbers on the card in hand.

## 10. A table for the card in front of you

[CAPABILITIES.md](CAPABILITIES.md) answers per family (NVIDIA on Windows, AMD on Linux, and so on), built from
[docs/data/capabilities.json](data/capabilities.json). **Done:** `tools/capability_table.py` also writes the
“What fits on the card in front of you” table from that JSON, and `--check` fails when the page disagrees.

## 11. Speed tables from saved runs

`nostroma bench report` and `nostroma bench compare` already write Markdown from a saved run. **Done:**
`tools/speed_tables.py` writes the README and [DETAILS.md](DETAILS.md) tables from the saved runs, and `--check`
fails when a page and the runs disagree.

## 12. Tag and remote hygiene

The `v0.2.16` tag was moved more than once, after its assets were uploaded, so a clone that fetched it early has a
different tree under the same name. The old remote `origin` is gone; the remote list names only `github`.

**Done:** `tools/check_release_hygiene.py` compares the tag's commit with the built one and the clone's remotes
without moving or fetching anything, `tools/test_check_release_hygiene.py` covers it, `tag-hygiene` runs it, and
`release.yml` runs it with `--no-exceptions` on the engine packages it is about to upload, before it
creates the draft release, so a tag that no longer names them stops the run, and a bundle that carries no engine
package stops there too, because there would be nothing to compare with the tag. A failed engine job also leaves the
draft unmade, like a failed installer job (item 8).

**Cleaned 4 December 2026:** the nine stale `refs/remotes/gh/*` were removed, no `backup/*` branch remains, and the
two backup branches were saved in a bundle beside the checkout
(`backup-pre-blink-and-pre-squash-2026-12-04.bundle`, 43,743,617 B) before they were deleted.

**Historical tag:** `v0.2.16` still points to `305245b` after being moved. Three old annotated tag objects still
named `v0.2.16` are unreachable and are left for `gc` to discard. The check now refuses a future release whose tag and
built commit disagree before the upload starts; the historical tag is not moved, and its one disagreement is
recorded in [docs/data/release-exceptions.json](data/release-exceptions.json), so the check prints it as KNOWN
instead of hiding it.

## 13. A first run that shows the agent working

A new person installs the app, opens a chat and types. **Done (`aeac1185`, `3fea4e67`, `841e0ff6`):** Settings → Tools
opens a small example folder, the agent is asked for one edit, the page shows the file before and after, and
`/api/agent/status` says plainly when the component is missing. The Harness tests approve and deny that edit; the
denial keeps `hello.txt` unchanged and the proposal is the `edit`, not a `read`. The installer ships the component
next to the host (`apps/host/server/index.mjs:259`), so a missing agent is a broken or absent folder, not a decision.

This is put first among the agent items because it is the one that decides whether someone stays. The items below
are for the person who already has the agent working.

It was measured here on 2 December 2026 by starting the host in a temporary profile: `GET /api/agent/status`
answered `component-missing`, and the default workspace was created under `Documents/Nostroma/Workspace`.

The component is in this checkout after all, at `apps/desktop/src-tauri/resources/harness`: 23,413 files,
240,253,775 bytes, version 0.2.1-alpha.3, commit `5719020`, built 23 November 2026, with `lib/bin.js` and its
`node_modules`. `resolveHarness` does not look there: it reads `NOSTROMA_HARNESS_DIR`, then `<install>/harness` (two
folders above `server/`, which is `apps/harness` here), then `<components>/harness`. So this item can be shown here
by naming that folder in `NOSTROMA_HARNESS_DIR`, and a checkout stages the component one folder away from where the
host looks.

Done: a first run, or one button in Settings → Tools, opens a small example folder, asks the agent for one change,
shows the file before and after, and says plainly when the component is missing and what to install.

## 14. A diff, and the files you choose

The General Audit shows each changed file with its diff, a binary file said plainly, and the files the person ticked.
**Done:** `GET /api/audit/diff` returns the list and its text under a cap; `POST /api/audit/commit` takes only those
paths (`git add -- <path>`), and `paths` absent keeps `git add -A`. `apps/host/tests/audit-changes-panel.test.mjs` and
`apps/host/tests/audit-commit.test.mjs` cover the panel and the route; 21 tests pass.

`askGit(cwd, args)` (`index.mjs:594`) is everything the new routes need, and the Manual gate already takes git
as look-only only where it can prove it.

Done: a route returns the changed files and their diff as text, with a size cap and a binary file said plainly;
a commit takes the chosen files only (`git add -- <path>`); and `paths` absent keeps today's `git add -A` byte for
byte, so nothing changes for a person who never opens the new screen. A push is a later item, not this one.

## 15. The project's own instructions

**Done:** Settings → Tools has a “Project instructions” switch, off by default. It adds the Harness's own
`agent-instructions` plugin (`maxBytes: 65536`) to the preset only when it is on, and the plugin reads `AGENTS.md` and
`CLAUDE.md` from the chat's project folder. This closes the first gap against freebuff and Claude Code: the rules of a
repository are what make an agent follow that repository's habits.

It changes behaviour on purpose, so it is opt-in: the preset is the profile of every chat, and the default path stays
byte-identical. The plugin takes up to 65,536 bytes, which in code is about 32,000 tokens at 2 characters a token (the
proportion measured on 22 October 2026 with a 118 KB log), against 9,830 tokens of output room at a 32K window
(`localOutputBudget`).

Done: the switch is off by default and remembered; the preset carries the plugin only when it is on; the real Harness
test proves that a project's `AGENTS.md` reached the prompt, that a chat outside a project got nothing, and that turning
the switch off stops the file from being read. `tests/agent-tools.test.mjs` and `tests/agent-tools-settings.test.mjs`
pass (38 tests, 37 pass, 1 skipped because it starts a real browser).

## 16. A project's settings

A `Workspace` holds `id`, `name`, `path`, `repo`, `aliases`, `color` and `archived`
(`apps/host/src/lib/types.ts:451-462`): no model, no mode and no tools. The PATCH route reads only `name`, `color`
and `archived` (`index.mjs:2347-2362`), so a key it does not know is ignored, and the chat's own choice is the
only choice.

Done when a project can name the model, the mode and the tools it starts with; when the chat's own choice still
wins; when a project with nothing chosen behaves as today; and when a project saved before the change reads the
same.

## 17. `nostroma code`, the agent from the terminal

`nostroma` is the Terminal (`nostroma_cli/cli.py`): `serve`, `profile`, `components`, `doctor` and
`repair-access`. Nothing there works a folder of code. Agents and scripts need a command, and freebuff and opencode
are commands first.

What is already done: the Harness has its own CLI, and `apps/host/server/agent/harness-runtime.mjs` together with
`profile.mjs` generate its profile and start it. So this is a wrapper around what exists, not a second agent.

Done when `nostroma code [folder]` starts the pinned Harness in that folder with the chosen model and mode; when
`--plan` prints what it would do and starts nothing, like `nostroma launch --plan`; and when, without the component,
it says the same sentence as `/api/agent/status`.

## 18. The host's own file, split

`apps/host/server/index.mjs` owns workspaces, git, audit, terminal, MCP, preview and chats in one `api()`.
**Done:** `server/workspaces.mjs` holds the list, the chat folder, the preview origin and git, and
`server/agent/git-commands.mjs` holds the gate's git table. The audit's commit runs `rev-parse`, `status`, `diff`
and `ls-tree` through `isReadOnlyGit`, which uses the gate's own table and parser; `add` and `commit` still run
outside that table. The gate's tests and the audit's commit tests pass without changing their expected behaviour.
