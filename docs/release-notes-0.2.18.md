# Nostroma 0.2.18 (draft)

Draft notes for the next build, 23 December 2026. 0.2.18 is not published; the tree still reports 0.2.17. This
page describes only the coding-agent packaging change measured in this task. The published 0.2.17 record is
[release-notes-0.2.17.md](release-notes-0.2.17.md).

## Coding agent runtime

- New chats use Nostroma's own coding loop. The DeepSeek Harness stays available as an optional runtime.
- To use the Harness for new chats, set `NOSTROMA_AGENT=harness` and restart the host. Remove the variable (or set
  `NOSTROMA_AGENT=own`) and restart to return new chats to the own loop. Existing chats keep the runtime recorded
  for them, and `NOSTROMA_AGENT=off` keeps the route agent-off behaviour.
- **Settings → App guide** has a `Coding agent runtime` row in all nine languages with the same switch.

## Packaging

- The normal installer no longer carries the Harness: it starts with the own loop and leaves `resources/harness` out.
  Stacking `apps/desktop/src-tauri/tauri.with-harness.conf.json` after `tauri.update.conf.json` builds the optional
  installer that carries it, so the explicit `NOSTROMA_AGENT=harness` switch works out of the box there. On the
  normal installer a Harness chat needs the component installed separately.
- **Measured on:** Windows x86_64, local NSIS build, 24 December 2026, from this tree with
  `src-tauri/tauri.update.conf.json` (`./node_modules/.bin/tauri build --bundles nsis ...`). Default installer:
  78,326,293 bytes (74.70 MiB), 158 `browser-mcp/` files in 7-Zip, 0 root `harness/` files. With
  `src-tauri/tauri.with-harness.conf.json`: 113,231,635 bytes (107.99 MiB), 23,415 `harness/` files, 158
  `browser-mcp/` files. The default is 34,905,342 bytes (30.8%) smaller. The staged `resources/harness` folder is
  240,254,670 bytes in 23,415 files (229.12 MiB). Earlier measurement on 23 December 2026, before this split:
  113,242,781 bytes with Harness and 75,889,005 bytes without it.
- The browser tool server (Playwright's MCP server and its two libraries) is staged in its own `resources/browser-mcp`
  folder instead of inside `resources/harness`, so the normal installer keeps the assistant's browser tools.
  Staged here: `@playwright/mcp` 0.0.80, `playwright` and `playwright-core` 1.63.0-alpha-2026-08-31, 17.6 MiB in
  156 files. The installer measurements above include that folder.
- **Not measured:** Linux AppImage/DEB sizes, signed or published installers, runtime speed, model quality, and
  live-model or real-Harness runs in this task.
