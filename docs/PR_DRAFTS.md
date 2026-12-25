# Desktop PR drafts

Versioned copy of the desktop pull-request descriptions. Measurements belong to
the evidence log in [AGENT_ROADMAP.md](AGENT_ROADMAP.md); these drafts only
point there.

## Sequence

1. `pr/audit-remediation` -> `main`.
2. `pr/verified-closeout` -> `pr/audit-remediation`; retarget to `main` after PR 1 merges.
3. `pr/ui-models` -> `main`.
4. `pr/setup-download-test` -> `main`.
5. `pr/own-loop-qwen4-fixes` -> `pr/verified-closeout`; retarget after the stack merges.

Push and PR creation need explicit approval. Android/Vulkan (`pr/android-vulkan`) is audited separately.

## 1. `pr/audit-remediation` -> `main`

Audit remediation A0-A8 for the own coding agent: safety floor and protected
instruction files, verification-evidence checks, workspace-snapshot hardening,
stop-gate/compaction/edit edge tests, closed roadmap and evidence rows.
Focused checks and limits are recorded in the `AGENT_ROADMAP.md` evidence log.
No push yet.

## 2. `pr/verified-closeout` -> `pr/audit-remediation`

Adds verified-closeout quiescence (helpers and background jobs stop before a
verification check and before the final answer), the real-model scripts and
their reports, and the follow-up test fixes. Passing and failed runs, including
the kept failed reports, are listed in `AGENT_ROADMAP.md`. No push yet.

## 4. `pr/ui-models` -> `main`

Separates model download from load, adds the model/load plan and localized
messages, workspace locking and delete-project controls, and the opt-in coding
guide setting. Focused model and workspace evidence is in the
`AGENT_ROADMAP.md` evidence log; it includes the locked-project conflict test.
No push yet.

## 5. `pr/setup-download-test` -> `main`

Small maintenance change that makes the setup download-length test runnable
from the repository root. Keep separate from the feature branches. No push yet.

## 6. `pr/own-loop-qwen4-fixes` -> `pr/verified-closeout`

Own-loop local-model fixes for Qwen4 (edit syntax guard and closest-text hint, failure text, reread after failed edit, steered repeats, small-steps prompt, local argument repair and embedded Qwen parameter split, local-only missing closer repair) plus the coding-eval flags and hard suite. Boolean text arguments and a stray closing thinking tag in streamed answers are handled only for local models; non-local targets keep strict JSON types and the existing stream handling. Ten fixed runs per model, five Qwen3.8-Flash-Next IQ3_S runs (25/25, the same as the parent branch, so no measurable gain), and the limits are in the `AGENT_ROADMAP.md` decision log. The 67 JSON evaluation reports are not in this PR; they are on branch `reports/own-loop-eval-20261225` (same base `pr/verified-closeout`), so the diff carries only the loop fixes, tests, eval fixtures and docs.
