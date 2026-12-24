# Desktop PR drafts

Versioned copy of the desktop pull-request descriptions. Evidence lives in
[AGENT_ROADMAP.md](AGENT_ROADMAP.md); do not duplicate measurements here.

## Sequence

1. `pr/audit-remediation` -> `main`.
2. `pr/verified-closeout` -> `pr/audit-remediation`; retarget to `main` after PR 1 merges.
3. `pr/ui-models` -> `main`.
4. `pr/setup-download-test` -> `main`.

Push and PR creation need explicit approval. Android/Vulkan (`pr/android-vulkan`) is audited separately.

## 1. `pr/audit-remediation` -> `main`

Audit remediation A0-A8 for the own coding agent: safety floor and protected
instruction files, verification-evidence checks, workspace-snapshot hardening,
stop-gate/compaction/edit edge tests, closed roadmap and evidence rows.
Measured at `fb87e461`: `npm run --silent typecheck` exit 0; focused tests
`models-download-load` 27/27, `workspaces` 15/15, `plan-locales` 11/11.
Full-suite result for the matching `audit-remediation` branch is recorded in
`AGENT_ROADMAP.md` (do not claim it for this split branch until rerun here).
No push yet.

## 2. `pr/verified-closeout` -> `pr/audit-remediation`

Adds verified-closeout quiescence (helpers and background jobs stop before a
verification check and before the final answer), the real-model scripts and
their reports, and the follow-up test fixes. New runs on this split branch:
job script PASS (`docs/verify-closeout-real-20261224-080033Z.json`); helper
script FAIL twice (`docs/verify-closeout-helper-real-20261224-080056Z.json`,
`docs/verify-closeout-helper-real-20261224-080132Z.json`) and earlier PASS
(`docs/verify-closeout-helper-real-20261224-061511Z.json`). Failed reports are
kept. Full-suite/build/UI results are recorded in `AGENT_ROADMAP.md`.
No push yet.

## 4. `pr/ui-models` -> `main`

Separates model download from load, adds the model/load plan and localized
messages, workspace locking and delete-project controls, and the opt-in coding
guide setting. Evidence: `models-download-load.test.mjs` 27/27 and
`workspaces.test.mjs` 15/15 at `fb87e461` (`AGENT_ROADMAP.md`), including the
locked-project 409 conflict test. The rest of the measured evidence is in the
roadmap. No push yet.

## 5. `pr/setup-download-test` -> `main`

Small maintenance change that makes the setup download-length test runnable
from the repository root. Keep separate from the feature branches. No push yet.
