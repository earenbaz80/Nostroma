# UI backlog from the October 2026 campaign

When the dated UI documents moved to [history/apps/host](../../../history/apps/host/docs), the requirements in them that were not done, or not shown to be done, were copied here.
Each row names its source in `history/`. "Open" means a search of `src/` and `server/` on 7 November 2026 found nothing for it. "Check" means related
code exists but nothing shows the requirement was met or tested. This is a list to triage, not a promise.
The security scan and its own pending items live in the [audit roadmap](../../../docs/AUDIT_ROADMAP.md); this page is the UI half.

## Open

| Item | Source |
| --- | --- |
| Measure dragging and streaming on representative hardware (`scripts/motionbudget.mjs`); the scroll part is measured and recorded below. **Still open:** dragging and streaming (tokens arriving while the page scrolls) - the script only scrolls, so neither is measured. The brand LED's animated drop-shadow is not a scroll effect: the script used to switch every animation off and then the ratio measured the LED instead (874 ms against the 510 ms with every animation off on 27 November 2026), while the four scroll rules together read 508 ms against the same 510 ms. That is why only the scroll animations are switched off now, and whether the LED needs a budget of its own is not decided. **Done 27 Nov 2026, scroll:** measured on Windows, Node 26.13.0, RTX 5060 Ti, simulated host: the harness opens `#/monitor`, the only screen that mounts a scroll-driven effect (the header hairline, 745 px of scroll room at 1512x700), and finds the rules in the DOM instead of scrolling a page that mounted none. Shipped against the same page with those animations off read **1.013x and 0.984x** against the 1.2x budget, 480 frames per pass, three passes with the first discarded and the median of the rest: within budget, exit 0. The probe still discriminates at 4.70x, so the ratio is not empty, and the check prints the effect it compared (`st-headline`). Limits: scroll only, on one screen, on this machine. | docs/engine-models-onboarding-2026-10-05.md, Remaining 6 |
| A browser performance benchmark with a 3,000-row model catalog. | docs/engine-models-onboarding-2026-10-05.md, Verification |
| Decide the model card metrics (B08: reading speed, answer speed and task quality) and the profile names (B13: keep Agentic / Balanced / Performance, or rename) with real participants. The shipped choices were provisional. | docs/persona-review-2026-10-05/decision-report.md, Unresolved choices |
| Platform checks never run: a normal-browser export download, launch from the installed manifest, favicon fallbacks, OS appearance changes, forced-colors mode, a deliberate image failure, native icon packaging. | docs/design-improvements-2026-10-05.md, Remaining boundaries 2 |
| A safety cue when the engine settings leave their defaults. | docs/plans/03-engine-tuning.md |
| "Copy as cURL" in the Serving request drawer. **Done 30 Nov 2026:** the Request details drawer now carries the block and its copy button, built by `src/lib/request-curl.ts` from that request's own endpoint and model (`src/screens/Serving.tsx`), with the key header only when the server asks for one; the connection guide builds its template with the same function. `tests/serving-request-curl.test.mjs` covers the three body shapes, the key header and both call sites. Limits: the prompt is not kept, so the copied body is a placeholder, and this was checked at source and test level, not driven in a browser. | docs/plans/05-serving.md |
| Settings: grouping and per-section resets. | docs/plans/08-settings.md |
| First run: a confirmation about local data. **Done 30 Nov 2026:** the download step states, beside the folder row it already shows, that the model files go into that folder on this computer and nothing is uploaded (`data-onboard="local"` in `src/components/GuidedSetup.tsx`; sentence `s9273`, translated in all nine languages). `tests/first-run-local-data.test.mjs` checks it sits inside the download card, not on the welcome step, and that every language carries it. Limits: it is a statement the person can see and check against the folder, not an acknowledgement they must confirm; checked at source and test level, not in a running setup. | docs/plans/09-first-run.md |
| Command palette: a Recents group. **Done 30 Nov 2026:** `go()` records the screen it opens (`src/lib/palette-recents.ts`: this window's history, newest first, five at most), and the palette lists those screens as a **Recent** group above the rest while the query is empty, collapsed once anything is typed, as plan 11 asks. The label has an id in all nine languages (`s9272`). `tests/palette-recents.test.mjs` covers the order, the move-to-top, the cap, both call sites and the translations. Limits: only screens opened through `go()` are recorded (`navigate()` called directly is not), the history lives in memory so a reload starts it again, and this was checked at source and test level, not driven in a browser. | docs/plans/11-command-palette.md |
| Time expectations on long operations. **Done 30 Nov 2026:** the image model download was the one long operation that showed a percentage and no time; `usePercentEta`/`percentEtaMinutes` (`src/lib/download-eta.ts`) now estimate from the observed rate, in the same words as the size-based estimate, and the download row shows them (`src/components/RunImageModel.tsx`). The others already had theirs: setup and Models (size-based ETA), the engine first run, and the tuning dialog's own 'about 20 minutes'. `tests/estimate-percent-eta.test.mjs` covers the stalled and too-short cases, the rate, and the four call sites. Limits: an estimate needs ten seconds of movement before it says anything, and this was checked at source and test level, not watched in a running download. | docs/plans/14-states.md |
| An accessibility "fatigue budget". | docs/plans/16-accessibility.md |

## Check

| Item | Source |
| --- | --- |
| A screen-reader pass, forced colors, contrast in every interactive state, the reading-size and focus matrix. 200% browser zoom was checked for Engine, Models and setup only. | engine-models-onboarding (Remaining 5); design-improvements (UI-18); persona implementation-verification |
| Model fit from measured free headroom and the native engine's real footprint (the recommendation uses memory class). | engine-models-onboarding (Remaining 4); design-improvements (MODEL-03) |
| Benchmark evidence: engine build and driver identity, and rules for when a measurement stops being valid. | engine-models-onboarding, Remaining 3 |
| Curated agent and tool candidates, the Balanced ordering and comparable throughput data. | engine-models-onboarding, Remaining 2 |
| Download resume and browser fault injection on the native path. **Done 28 Nov 2026, the update path's downloads:** `tests/terminal/test_download_integrity.py` stops a run on purpose three ways - a connection cut at half, a body that ends before its Content-Length, and a name that does not resolve - and shows that the `.part` keeps the bytes that arrived (exactly the half, the truncated part below the whole file, and the earlier half untouched through the failed lookup), that the next run asks for one range from where it stopped (`[(kept, SIZE-1)]`, not the file again), and that it ends with the pinned SHA-256; 33 tests in that file, all passing. That is `nostroma_control/transfer.py`, the download the control's updates use. Limits: a local server and a fixture of 41 pieces of 64 KiB, not a real network. **Still open:** the app's own update is fetched with `tauri_plugin_updater`'s `Update::download` (`apps/desktop/src-tauri/src/updater.rs:133`), which hands the whole archive back in memory, so nothing resumes an interrupted app update; and browser fault injection (a dropped or truncated answer for the page's own requests) has no test. | engine-models-onboarding, Verification and Recovery |
| Real subagent orchestration (the demo engine had none). | annotations-followup-2026-10-09.md |
| PDF input to the model (pictures work). | annotations-followup-2026-10-09.md |
| Scheduled tasks that use file, shell, web, email and calendar tools. | user-feedback-2026-10-06.md |
| LAN sharing as an explicit opt-in, with a test. | user-feedback-2026-10-06.md; dsh-recon.md |
| A Windows and Linux save picker for the Monitor image export. | ui-followup-2026-10-06.md |
| A live Cloudflare tunnel run (only a connector fixture was used). | ui-followup-2026-10-06.md |
| Live microphone dictation (tested with simulated events only). | annotations-19-2026-10-09.md |
| One coordinated arrow-key navigation system for menus (optional). | design-improvements, UI-11-12 |
| Session-log export delivery in a normal browser. | design-improvements, CHAT-08 |
| Windows and Linux runtime lifecycle, native tool and image grants, privacy and logging, native sensors. | design-improvements, Remaining boundaries 1 |
| A human credential workflow test for Serving; native cancellation; assistive-technology announcements for invalid fields. | design-improvements, SERVE-05 to 07, UI-01-04 |
| Plans: first-run scan substance, a labelled theme toggle, gauge animation, skeletons, operation-failed empties, a motion duration budget. | docs/plans/09, 10, 12, 14, 15 |
| Shared items with no recorded closure: the loaded model shown in four places, context described in different words, destructive actions styled like navigation, value fills that jump. | docs/plans/INDEX-CHECKLIST.md, "Present on multiple screens" |

## Not captured individually

- The 16 screen plans list about 190 numbered items, of which the index says about a quarter were executed. The rest stay in
  [history/apps/host/docs/plans](../../../history/apps/host/docs/plans/README.md); read the plan for a screen before changing that screen.
- The audit-fix campaign left 80 of its 177 findings as "optional, not scheduled" (all low priority); 91 were implemented and 6 closed by removal.
  The finding ids and the task each belongs to are in [history/apps/host/audit-fixes/FINDING-STATUS.md](../../../history/apps/host/audit-fixes/FINDING-STATUS.md).
  By task: T11 chat 18, T13 serving 13, T09 model page 8, T15 skills and tasks 7, T10 engine page 6, T16 settings and setup 5, T18 preview panel 4,
  T01, T03, T12 and T19 three each, T05 and T17 two each, T04, T07 and T14 one each.
- Declined by the owner, so not backlog: Tuning's nine flat fields in two groups, the Settings section order, renaming "More" to Settings, and repeating About's config paths.
