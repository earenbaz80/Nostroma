# A mirror for Nostroma: what each side keeps, what travels, and what stays out

This page describes a shape, not a feature. The wider mirror described here is not built: there is no
hosted backend, no inbox queue and no live signal. A smaller LAN link is built: the Android app in
`apps/android` pairs with a desktop from Settings > Phone (QR code, or desktop address and a 6-digit
code), sends its token on each request, uses the large desktop model through the bridge's `/v1/*` relay,
and reads and writes chats through `/mirror/chats` with a base revision (a 409 conflict makes the phone
reload instead of overwriting). The phone does not run the large desktop models locally; it can use them only
remotely from the paired computer. Pairing is off until someone starts it, the desktop stores only a hash
of each device token, and Stop pairing closes the listener. It copies the pieces I observed in
Freebuff's mirror and says what each one would be for Nostroma.

Two words first. The **owner** is the computer that runs the engine and keeps the chats: today the app
(`apps/host`) on the machine with the model. The **window** is another device showing those chats and
writing into them: a phone browser, or a second Nostroma.

## What I saw in Freebuff

Static reading of the packaged `resources/orchestrator/orchestrator.js` (source path
`src/server/services/mirror-api.ts`). I did not run it.

| I saw | In plain words |
| --- | --- |
| `machineId()` | A random UUID, minted once and saved. It is not a hardware fingerprint. |
| `mirror/sync:heartbeat` | The owner says it is still there. |
| `mirror/sync:upsertThreads`, `upsertMessages` | The owner pushes its chats and messages, one way. |
| `mirror/sync:removeThreads` | The owner marks a chat as deleted. |
| `mirror/sync:truncateMessages` | The owner says a chat's history was cut, so the other copy cuts too. |
| `mirror/sync:setLive`, `clearLive` | The owner says which chat is open, and when none is. |
| `mirror/inbox:listPending`, `claim`, `complete` | The other side leaves changes as jobs; a job is claimed before it is applied and completed after. |
| `mirror/read:listThreadIds`, `liveDemand` | The other side asks which chats exist and which one it wants to follow. |
| `createConvexTransport(url, tokens, live)` | The transport is a hosted service, signed in with tokens, not the owner's own port. |
| `mirrorBackend` | It needs `backend === "convex"` and a `convexUrl`; without them it says the server did not say where the mirror lives, and retries. |
| `MirrorNotAuthenticatedError` | The mirror needs an account. Signed out, the inbox waits. |

The shape is three moves: the owner pushes, the other side queues its own changes, and reads tell the
other side what to ask for. The owner stays the only truth.

## The same shape for Nostroma

**Assumption:** the owner is the app that runs the engine, and the window is a browser on another device
on the same network. If the two sides should be something else, this page changes with them.

### What each side keeps

| Side | Keeps | Writes |
| --- | --- | --- |
| Owner (the machine with the engine) | The chats of each project folder, their messages, their archived or open state, and the folder each chat belongs to. These stay the only truth. | Everything: a message, an edit, a delete, a folder move, an archive. |
| Window (the other device) | A copy of the chat list, the messages it has seen, and its own pending changes. Nothing it holds outranks the owner. | Only its own pending changes: a message, an edit, a delete. |
| Neither side | Model files, engine files, downloads and installs, terminal output, API keys, ports, GPU and machine settings, file paths outside the chats. | — |

An image travels as a hash and its bytes only when the window asks for that one image, and the owner's
folder rules decide whether it may. The owner never takes its model list, jobs or terminal from the
window.

### What travels

- **Down, one way:** the chat list for a folder (id, title, archived, last message time), the messages
  of the chats the window asked for, and one "live" signal: which chat is open on the owner now.
- **Up, as a job:** the window's message, edit or delete. The owner applies it, and then its own push is
  what the window sees.
- **Nothing else:** no engine setting, no model name or path, no download progress, no log, no terminal
  output, no key, no path outside the chat folders.

### What stays out, and why

- The mirror is **off by default**. The owner asks once, in the app, before it accepts a window.
- A window's change shows as pending until the owner applies it. A conflict never resolves on the window:
  the owner's chats win, and the window re-reads them. (Today the app already says "Files stay on your
  computer" and "Nothing is uploaded"; a mirror would need its own words next to those.)
- A delete travels as a name with a time, so a late push never brings a deleted chat back. A cut history
  travels as a cut, not as "these messages are missing".
- "Live" is a hint for the window ("show this chat"), never a command that opens or closes one.
- The window cannot change what runs on the owner: no model, no engine update, no download, no terminal,
  no port, and no folder outside the chats.
- The mirror is bounded: a heartbeat every few seconds, a stop after a short silence, and a size and age
  limit for a pending job. The numbers are not chosen here.

### What Nostroma would need that Freebuff has

| Freebuff has | Nostroma would need | Present today |
| --- | --- | --- |
| `machineId`, a saved UUID | A name saved once in the data folder, kept when the app is reinstalled over the same folder. | Nothing. |
| A hosted backend with tokens | An account, or a relay the user runs. Nostroma has no login and no cloud. | `--access lan` serves inference only; the app's API has no login on `127.0.0.1`. |
| A phone app | A browser page on the same network, or a second app. | The Android app in `apps/android` pairs through Settings > Phone and reads/writes chats and uses the large desktop model over LAN; the phone runs only small models locally. The host still serves the web UI only on the machine (`127.0.0.1:8791`). |
| The inbox jobs | A queue with claim, complete, retry and a stop time. | Nothing. |
| Push after each change | A watcher that pushes one change without copying the whole folder. | Nothing. |

That table is the work, and none of it is needed for the app or the Terminal as they are today.

## What this page does not decide

The transport (loopback, LAN, a tunnel, or the user's own relay), the store, the queue's shape, the key
and encryption, the retention, the retry numbers, and whether the window gets the whole chat list or one
folder at a time. Each one is a choice or a measurement for a separate page.

## Evidence and limits

- Observed: the mirror verbs, names, `machineId` and `mirrorBackend` above, read from the packaged
  `orchestrator.js` (`src/server/services/mirror-api.ts`). This is static reading, not runtime
  behaviour, and I did not sign in or run a mirror.
- Not seen: the backend's schema and retention, the other side's copy, how two edits to the same message
  are ordered, whether the other side may delete, retries and size limits, encryption and sign-in
  details, and how Freebuff's `machineId` survives a reinstall. Those stay unknown.
- Read for context: [INSTALL.md](INSTALL.md) (the app and the Terminal), [TERMINAL.md](TERMINAL.md) (what
  the Terminal owns), [MCP_SERVER.md](MCP_SERVER.md) (a server the assistant adds), [ROADMAP.md](ROADMAP.md).
