# Nostra1 instruction and tool-use data (P5.1/P5.3)

`build_sft.py` generates a project-owned synthetic instruction and tool-use dataset for `nostra1_tiny`.
It is deterministic with `--seed` (default 0) and covers six categories: arithmetic, following,
code-reading, tool-format JSON, general facts and tool-use dialogues with the own agent's canonical
tools (`read`, `write`, `edit`, `glob`, `grep`, `bash`/`pwsh`).

Every example is rendered with `research/tokenizer/chat_template.jinja` (ChatML + XML tool calls) and
written to `out/train.jsonl` and `out/heldout.jsonl` (ignored; regenerate them with the command below).
No example uses a prompt from the fixed general evaluation set `research/general-eval/set.json`; the
build asserts zero collisions.

```sh
python research/sft/build_sft.py
```

Writes:

- `out/train.jsonl`, `out/heldout.jsonl`: one JSON object per line with `text`, `category`,
  `messages` and, for tool-use examples, `tools`.
- `report.json`: counts, categories, source id and license, contamination check.
- `token_report.json`: token counts measured with `nostra1-32768` (rendered text + EOS id 2).

Source id: `NOSTROMA-SFT-SYNTH-2026-12-28`; license MIT (project-owned, generated data).

Training on this dataset uses `research/train/sft.py` (loss is computed on assistant tokens only).
