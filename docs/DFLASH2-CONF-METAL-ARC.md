# Re-measuring the tuned DFlash2 confidence on Metal and Arc

The tuned DFlash2 packs were rebuilt on 2026-12-10 (see `data/dflash2-tuned/NOTICE.md`). Their speed was measured on
CUDA only. The confidences Metal and Arc use still come from the earlier bytes:

| Platform | Set | Engine confidence | Tuned pack confidence | Default in `nostroma_control/drafting.py` | Measured with these bytes |
| --- | --- | --- | --- | --- | --- |
| Metal (M5 Max 128 GB) | UD-Q4_K_XL, UD-IQ4_XS-v31 | `BACKEND_CONF["metal"]` = 0.5 | `SET_DEFAULTS[("metal", …)].tuned_conf` = 0.7 | yes | no |
| SYCL (Arc A750) | IQ3_XXS | `BACKEND_CONF["sycl"]` = 0.6 | `tuned_conf` = None (uses 0.6) | yes | no |

This page is the procedure to re-measure them. It changes no default. A change to a default comes later, alone, with
the numbers that justify it.

## What is needed

- **Metal:** an Apple Silicon Mac with enough memory for the set (the M5 Max 128 GB is the machine the defaults were
  measured on), macOS, the repo checked out, the engine built from the 0.1.62 source with `metal/setup_mac.py` (a Mac's
  `nostroma --version` says `0.1.60-metal`: the Metal build has its own version string), and the model downloaded with
  its setup. Two sets are in scope: `UD-Q4_K_XL` and `UD-IQ4_XS-v31`.
- **Arc:** a PC with an Intel Arc A-series card (the A750 is the reference), the Windows or Linux SYCL engine built from
  the 0.1.62 source, and the `IQ3_XXS` set. The engine refuses the Q4_0-selector pack, so Arc uses the bf16-selector file.
- **Both:** four drafter files (stock and tuned, in the one format of each platform), the draft vocabulary and about an
  hour of a quiet machine.

The files, on the machine that measures:

| File, under `<data>/dflash2/` | Bytes | SHA-256 | Used by |
| --- | ---: | --- | --- |
| `qwen3.8-flash-next-dflash2.q4_0.pack` | 522,458,112 | `cda40d62d0eb…49f1` | stock, Arc |
| `qwen3.8-flash-next-dflash2.q4_0-selq4.pack` | 339,694,592 | `4a42b98220ea…93ecd` | stock, Metal |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | 339,694,592 | `0c0d563b2317…f0e5` | tuned, Metal |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | 522,458,112 | `4a187d5b37a2…fb56` | tuned, Arc |

**Get the stock file.** `nostroma drafting fetch --family qwen --model iq3_s --mode dflash2 --data-dir <data>`
downloads the pinned bf16 stock, checks it and, on a machine whose engine reads Q4_0 selector tables (Metal, CUDA, HIP),
makes the converted stock beside it (`drafting_fetch.convert_selector`, a second or two). Arc's engine reads the bf16
file only, so the same command on the Arc PC leaves `…q4_0.pack` and no converted file. The stock pins are
`PACK_BYTES`/`PACK_SHA256` and `CONVERTED_BYTES`/`CONVERTED_SHA256` in `nostroma_control/drafting.py`; the tuned pins are
there too (`TUNED_*`) and in `data/dflash2-tuned/NOTICE.md`. A file with other bytes is another drafter.

**Compare like with like.** On Metal the stock is the converted file (`…q4_0-selq4.pack`), not the bf16 one: the
Q4_0-selector swap changes memory, not the drafts, but it is a different file, and the shipped 0.5-vs-0.7 comparison
used this pair. Arc's stock is the bf16 file.

## The text

`--spec-follow` forces the continuation from a token-id file, so both packs produce the same words and only the
drafter differs. Make the ids from the model pack's own tokenizer, 600 ids of real text:

```sh
python tools/dflash2/train/mk_ids.py /tmp/df2-docs 600 <model pack folder> docs/A770_SPEED_SPEC.md
python tools/dflash2/train/mk_ids.py /tmp/df2-code 600 <model pack folder> nostroma_control/drafting.py
```

`first.ids` is the one-token prompt; `rest.ids` is the forced text. A second text matters: the confidence that wins on
prose can lose on code. Run the sweep on both and report both.

## The sweep

The run config the setup wrote already holds the engine's own flags for this Mac or this Arc card (`exe`, `args`,
`cwd`): `nostroma-ud-q4_k_xl.json` on a Mac, the config `nostroma launch` wrote on the Arc PC. `conf_sweep.py` keeps
them and replaces only the drafting flags, so the same command works on both platforms. It also refuses a stock and a
tuned pack of different selector families (a selq4 stock with a bf16sel tuned file, or the reverse), read from the
size the packer makes for each format: on Metal the bf16 stock cannot be passed by mistake.

```sh
# Metal, UD-Q4_K_XL: the tuned file at 0.35 / 0.5 / 0.6 / 0.7 / 0.8 against the stock file at the same values
python tools/dflash2/train/conf_sweep.py --config ~/nostroma-ud-q4_k_xl.json \
    --stock  <data>/dflash2/qwen3.8-flash-next-dflash2.q4_0-selq4.pack \
    --tuned  <data>/dflash2/qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack \
    --vocab  <data>/dflash2/draft_vocab.bin --ids /tmp/df2-docs \
    --confs 0.35,0.5,0.6,0.7,0.8 --rounds 3 --spec 6 --warmup 32 \
    --out ~/df2-metal-ud-q4_k_xl-docs --tag "M5 Max 128 GB, UD-Q4_K_XL, docs"

# Arc, IQ3_XXS: the bf16-selector file at the same values (the setup writes ~/nostroma-iq3_xxs.json;
# on Windows, C:\Users\<you>\nostroma-iq3_xxs.json)
python tools/dflash2/train/conf_sweep.py --config ~/nostroma-iq3_xxs.json \
    --stock  <data>/dflash2/qwen3.8-flash-next-dflash2.q4_0.pack \
    --tuned  <data>/dflash2/qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack \
    --vocab  <data>/dflash2/draft_vocab.bin --ids /tmp/df2-docs \
    --confs 0.35,0.5,0.6,0.7,0.8 --rounds 3 --spec 6 --warmup 32 \
    --out ~/df2-arc-iq3_xxs-docs --tag "A750, IQ3_XXS, docs"
```

Run `--dry-run` first on the target machine: it prints the exact command and stops. If the config is missing or its
`args` are not the ones the setup runs, pass `--engine` and `--args` (a JSON list, or a shell-quoted string) instead.
Then do one real short run per platform (`--rounds 1 --confs 0.5 --warmup 8` with a 40-token id file) and look for the
`drafts accepted …` and `decode … tok/s` lines in the log before spending the hour.

One run loads the engine, so a sweep is `5 confs x 2 packs x 3 rounds = 30 runs` per text, plus one discarded warm-up per
pack (`--warmup 32`): the first tokens of a fresh engine are slower than the steady state. On the Arc A750 that is about
35 minutes for 600 forced tokens per run; on the M5 Max, less. Keep the machine otherwise idle and let it cool between
texts, not between runs.

## How to read the result

`results.json` holds every run and this table:

| conf | stock tok/s | tuned tok/s | tuned vs stock | pairs won | accepted stock -> tuned |
| ---: | ---: | ---: | ---: | ---: | ---: |

A confidence is accepted for the tuned pack when all of these hold:

1. the tuned pack is faster in every pair at that confidence (3 of 3 with the commands above);
2. the mean gain is at least +2% (the earlier measurement's scale: +4.5% / +3.4% on Metal, +5.4% on Arc);
3. the accepted share does not fall.

Otherwise the default stays. A result inside ±1% is a tie: keep the current value, and write the tie down. The forced
text proves the speed and the acceptance; it does not prove that free generation keeps the same words, so run one free
greedy prompt per pack (300 tokens, no `--spec-follow`) and compare the two outputs before publishing.

## If a value wins

Change one value, in one commit, with the numbers in the comment and the machine in it:

- Metal, the tuned confidence: `SET_DEFAULTS[("metal", "unsloth-ud-q4_k_xl")]` and
  `SET_DEFAULTS[("metal", "unsloth-ud-iq4_xs-v31")]` (`tuned_conf`). The stock confidence
  (`BACKEND_CONF["metal"]`) changes only if the sweep shows the stock pack itself is faster at another value.
- Arc, the tuned confidence: add `tuned_conf` to `SET_DEFAULTS[("sycl", "iq3_xxs")]` if it is not 0.6;
  `BACKEND_CONF["sycl"]` is the stock confidence and stays unless the stock sweep says otherwise.

Say in the commit what was measured, on which machine, with which text, and what was not measured. A set that was not
swept keeps its current entry.

## Limits

- The two packs were trained on repository text with IQ3_S as the target. Neither Metal's UD files nor Arc's IQ3_XXS
  were part of that training, so the gain on them can be smaller than on CUDA IQ3_S. That is what this sweep finds out.
- Metal uses unified memory and Arc streams experts from the card; neither follows the CUDA slot steps in
  `CONF_STEPS`. The confidence here is a property of the pack and the platform, not of the expert count.
- The engine's cap on the drafting window (`include/nostroma/core/draft_cap.hpp`) can lower `--spec 6` on some cards. The
  engine log says so; the sweep uses the same `--spec` for both packs, so the comparison stays fair.
