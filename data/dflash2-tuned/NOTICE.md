# Nostroma's tuned DFlash2 drafter (Apache-2.0, modified by Nostroma)

`qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` is a **modified copy** of the DFlash2 draft model
[incoai/Qwen3.8-Flash-Next-DFlash2](https://huggingface.co/incoai/Qwen3.8-Flash-Next-DFlash2), revision
`a22a1744e85c17364dcc54a6a420af7135d4c7f6`, Copyright Inco AI, licensed under the Apache License, Version 2.0 (the text is in `LICENSE`
beside this file). The upstream card names Inco AI as the author; the upstream repository carries no separate NOTICE file.

**What Nostroma changed:** the weights. Every parameter of the published draft model (603 M) was fine-tuned by Nostroma on 9,000
passages drawn from 88,011 rows of Nostroma's own repository text (documentation, packaging and source; no user data; the twelfth
chunk of taps was held out), with the Qwen3.8-Flash-Next IQ3_S quantization as the target, then packed into the engine's runtime format (Q4_0 matrices, Q4_0 selector tables; the layout of
`tools/dflash2_pack.py --q4_0-selector`). The pack is the same size as the unmodified one (339,694,592 bytes). The model code and the
architecture are unchanged. The pack's SHA-256 is `0c0d563b23172bc12b2a6cde1d9432cdc077bafe9a4a8b34096cc2707283f0e5`.

Measured on CUDA (RTX 5060 Ti), greedy, `--spec 6 --draft-conf 0.35`, stock and tuned packs interleaved on 1,998-token passages: +6.0% /
+7.2% output tokens per second on IQ3_S repository documentation, +5.9% / +6.2% on IQ3_XXS, and +7.2% / +6.0% on IQ3_S text outside the
training corpus; accepted drafts went from 38.2% to 45.5% (documentation), 37.6% to 46.1% (IQ3_XXS) and 48.7% to 58.6% (outside the
corpus). It changes how many words are guessed right, not the model: every guess is checked by the target model. The Metal and Arc
confidences were not re-measured with these bytes.

A second file, `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` (522,458,112 bytes, SHA-256 `4a187d5b37a2d606b4ccbe74c1938389704a5ac7805918ae8f5859dffb4afb56`), holds the same tuned weights packed with the bf16 selector tables
(`tools/dflash2_pack.py --q4_0`) for the engines that read no other layout (Intel Arc, SYCL). Everything above applies to it too, except
its speed: it accepts the same drafts as the Q4_0-selector file (59.2% / 59.4% against 48.7% for the stock file on the out-of-corpus
text), but gains less, +2.5% / +3.7% output tokens per second, because its bf16 codebooks take about 180 MiB more graphics memory and
that costs expert slots. Nostroma uses it on Arc at that card's usual confidence.

The training used only text from Nostroma's own tree: no user data and no model outputs were used.

The idea of the Q4_0 selector tables is nazeshinjite's (Apache-2.0): see `docs/DETAILS.md`, "Credits and licenses".

This file and `LICENSE` are copied next to the drafter file (`<data folder>/dflash2/`) when Nostroma fetches it, and are part of Nostroma's own
tree. Nostroma's code stays MIT ([`LICENSE`](../../LICENSE)); this drafter's weights are Apache-2.0.
