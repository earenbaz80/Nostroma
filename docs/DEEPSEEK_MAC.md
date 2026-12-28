# DeepSeek-V4.1-Flash-1214 on a Mac

DeepSeek support is restored (family `deepseek41`, engine component `nostroma-dsv41`). Setup and the app install the
engine under `<components>/shapes/dsv41/engine/` from a signed `nostroma-dsv41` package in the update feed. The model
streams the GGUF shards and Engram table from disk with the Metal engine. A signed macOS Metal package is not
published yet.

Releases 0.2.14–0.2.38 did not offer DeepSeek; this source tree restores the 1214 support for all shipped backends.

## Requirements

- Apple Silicon Mac with unified memory; set up with
  `./setup.sh --setup --yes --family deepseek41 --model GSQ-RCO-IQ1_S` (or `--gguf-dir` for files you already have).
- The 5-shard GSQ-RCO GGUF build (IQ1_S 96.71 GiB, IQ1_M 112.73 GiB, IQ2_XXS 129.27 GiB), an Engram table
  (IQ4_NL 103.0 GiB / official MXFP8 189.1 GiB safetensors; Q8_0 100.8 GiB only if supplied locally, not published at
  the pinned revision), and optionally the DSpark-3 drafter
  (7.92 GiB) and vision mmproj (Q8_0 0.48 GiB / BF16 0.91 GiB).
- Context 128K by default, 1M maximum; reasoning effort `none`/`low`/`medium`/`high`/`max`; DSML tool calls; see
  [DEEPSEEK41.md](DEEPSEEK41.md) for details.

## Not verified here

This tree's checks ran on Windows. The macOS Metal package was not built, downloaded or started on a Mac, and no real
DeepSeek answer was run (the main shards and Engram table were not present locally). Treat the Mac path as untested
until you try it on Apple Silicon.
