# Roadmap after 0.2.16

What follows the 0.2.16 pre-release, idea by idea, in the order it was proposed: from the one that pays first to the
one that needs the most work. This page is a plan, not a promise: nothing here is started, and no date is attached.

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
| 1 | Check the published page with a script | open |
| 2 | Release notes and the checklist from the release's own files | open |
| 3 | Measure the two CUDA packages alike, and build CUDA 12 for sm_120 | open |
| 4 | `install.ps1 -Version` | open |
| 5 | The audit to zero | open |
| 6 | Old setting names, and the keys the host ignores | open |
| 7 | Preheat the first prompt | open |
| 8 | 0.2.17, one platform at a time | open |
| 9 | Let the app tune the expert cache | open |
| 10 | A table for the card in front of you | open |
| 11 | Speed tables from saved runs | open |
| 12 | Tag and remote hygiene | open |

If only three are done, do 5, 1 and 3: a check that is always red, a release whose page is only checked by hand and
two packages that cannot be compared are the three that keep costing time on every release.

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

The only head-to-head so far is not one. On one RTX 5060 Ti, CUDA 13 wrote 128 tokens at 37.89 and 28.95 tokens a
second, with the first token at 3.4 and 4.9 s from a warm file cache. CUDA 12 wrote the same 128 tokens at 30.17 and
22.92, with the first token at 20.3 and 20.2 s from a cold one. The CUDA 13 runs drafted windows of up to 4 tokens
and the CUDA 12 runs up to 8, and the cache was warm in one set and cold in the other, so neither the speed nor the
first token can be read as a difference between the packages.

The CUDA 12 package also carries no build for this card: it is built for the 60 to 89 list, and this card is sm_120,
so it runs through PTX.

Done when both packages run the same prompt with the same drafted window and the same cache state, and when the
CUDA 12 build has an sm_120 build of its own. The two numbers then mean what they say.

## 4. `install.ps1 -Version`

The script has no parameter: it installs whatever release the feed names. 0.2.16 is a pre-release, so the one-line
install has to name the tag, and a release that turns out bad has no way back to a version that worked.

Done when the script takes a version, installs that release and its engine, and `-Version` unset still installs the
latest one.

## 5. The audit to zero

`npm run audit` in `apps/host` exits 1 today at `97b7d421` with 13 new failures: two in `app.css` (a looping
`st-loop-dots` and a raw `3.2s`), five in `liquid.css` (three gradients and two `st-breathe` loops), four literal
colours in the eink heatmap in `nostroma-crt.css`, and two `10px` font sizes in `workbench.css`. The recorded
ceiling for `nostroma-crt.css` is 9/5 and may only come down. The audit also failed before the GUI change of this
day, measured with the tree stashed, so this is not a regression it brought.

Done when it exits 0, and when the ceilings are recorded debt that never grows.

## 6. Old setting names, and the keys the host ignores

Settings have one name, `NOSTROMA_<SETTING>`, with no second name and no fallback: a setting under an old name is
simply unset, and nothing says so. A saved profile or a script from before the rename keeps a value that no longer
applies, and the program starts with a default nobody chose.

Done when a start names the setting it did not read and the file it came from, and when a key the host does not know
is named instead of being passed over in silence.

## 7. Preheat the first prompt

The first prompt waits for the model to be read. The model was read from the SSD at about 3.02 GiB a second on this
machine, and the first token took 20.3 and 20.2 s from a cold file cache against 3.4 and 4.9 s warm, but those two
sets come from different packages (CUDA 12 cold, CUDA 13 warm), so no one has measured one package warm and cold yet.
Item 3 has to come first for the size of the gain to be known.

Done when opening a conversation reads the model, or sends one small prompt, before the reader types, and the first
real prompt is measured again on the same card.

## 8. 0.2.17, one platform at a time

There is no release workflow: the workflows are backends, brand lockups, checks, Docker images, docs, intake, reopen,
scripts, snapshot, two for the Terminal and its monitor, title area and a Windows install. The 10 assets of 0.2.16
were assembled and uploaded by hand, Windows first.

Done when each platform has its own job that builds, checks its own installer and uploads its own assets, chained so
that Linux can go out when Windows fails, and the feed is written by the same run.

## 9. Let the app tune the expert cache

The expert cache is one block unless `vram_elastic` is on, and even then nothing resizes on its own: the segments move
only when asked. Someone has to choose the setting.

Done when the app reads what the card has, tries a setting, measures it and keeps the better one, opt-in by default,
with the trial and its numbers on the card in hand.

## 10. A table for the card in front of you

[CAPABILITIES.md](CAPABILITIES.md) answers per family (NVIDIA on Windows, AMD on Linux, and so on), built from
[docs/data/capabilities.json](data/capabilities.json). It does not answer whether this card holds this model at this
context, which is the question people ask.

Done when the table takes the card's memory and the published numbers and says what fits on that card, and when it is
built from the same JSON instead of being typed.

## 11. Speed tables from saved runs

`nostroma bench report` and `nostroma bench compare` already write Markdown from a saved run. The speed tables in
the README and in [DETAILS.md](DETAILS.md) are typed by hand.

Done when one command writes each table from the saved runs, and a check fails when a page and the runs disagree.

## 12. Tag and remote hygiene

The `v0.2.16` tag was moved more than once, after its assets were uploaded, so a clone that fetched it early has a
different tree under the same name. `origin` is an old local bundle and the real remote is `github`, which makes a
push easy to send to the wrong place.

Done when a tag is never moved (a wrong tag means a new version), when the upload checks the tag's commit against the
built one before it starts, and when a clone has one remote that is the real repository.
