# Nono, the assistant beside the chat

Nono is the desktop app's small companion. It shows what the chat is doing and hands over one tip at a time.
This page describes what it does and where its controls are.

## Where Nono sits

Nono is the pair of narrow bars with two eyes at the bottom corner of the chat, above the message box. You can drag it
to another place; the app remembers where you left it. **Put Nono back** returns it to the edge. Its corner can also be
set to **Bottom** or **Top** in its settings.

Click Nono for the next tip. Right-click it to hide it; the button in the chat header shows it again. Nono is visible
and moving by default.

## Faces and moments

Nono's eyes change with the conversation. The dialog lists every expression:

| Expression | When it comes |
| --- | --- |
| Idle | Nothing needs the eyes. |
| Curious | You are typing, a message arrived, or you picked words. |
| Thinking | An answer is streaming. |
| Waiting | Nono needs your answer. |
| Done | The last answer just ended; the eyes nod in green. |
| Happy | The pointer is on Nono, or its tip is open. |
| Oops | The last reply failed. |
| Sad | A long answer has come, and the face sits with it. |
| Annoyed | A step in the last reply failed or was refused. |

A halo and a bulb (or a question mark) beside the face mark that Nono has something to say or a question.

The eight moments happen on their own: **Blink**, **Sleep**, **Wink**, **Read**, **Writing**, **Checking**, **Search**
and **Helper**. For example, Nono sleeps and shows three z's after a while with no activity, reads when a file opens,
and nods twice when a helper starts.

## How the eyes move

Nono looks at what matters, in this order: the message box while you type, a new message, the project in the sidebar,
and the pointer. With nothing to look at, the eyes glance around now and then and blink at uneven intervals.

When the pointer or the conversation is off to one side, the whole pair leans that way, and each eye travels inside
its own socket so the look still lands on what it is looking at. Typing leans the pair all the way; the pointer leans
it a little less.

After 75 seconds with no message, no answer and no pointer, the lids rest, the blink runs slower and three z's drift
up from the corner. The first gesture or the next message wakes the face.

With motion reduced, the eyes stop travelling and a blink becomes a short fade; they still blink, because a face that
never blinks reads as broken. **Quiet Nono** stops the blink and every other movement.

## Cues and their order

A cue is a line about the conversation with the one thing it can do. Several can wait at once; Nono says one at a
time, in the order that matters:

1. A reply that failed: **Ask again**, and **Explain it** when the engine said why.
2. A question or an approval waiting in this chat: **Answer it**.
3. A question waiting in another chat: **Go to that chat**.
4. Checks you asked to run have finished: **Show the output**.
5. Checks that ran before the answer on screen changed files: **Run the checks again**.
6. A step that failed or was refused: **Go to the step**.
7. A model downloading or loading: the engine's own sentence.
8. An error in the console under a preview: **Sandbox**.
9. A message of yours queued behind the reply: **Go to the last message**.
10. You scrolled above the latest reply: **Go to the last message**.
11. Files the answer changed: **Show**.
12. A long answer: **Copy**.
13. A copy just made: **Write a message**.

The bubble counts the others waiting (**1 more waiting**) and **Next** moves through them. A cue stays until its reason
is gone or you close it; a tip closes itself after 9 seconds, and its countdown holds while the pointer or the keyboard
is inside the bubble.

## Tips and offers

Nono shows one tip at a time. A tip can carry one action button that does what the sentence says, such as opening a
sandbox, running a shell block in the Workbench terminal, or starting a plan. A tip also has **Hide this tip**, which
puts it away for good and offers **Undo**, and a close button.

Tips also appear for what just happened:

- When the context window is above 75% or 90% full, a tip offers **Compact**.
- In a long chat, a tip offers to start a new chat.
- On a project with uncommitted files, Nono offers a review: it writes the review request into the message box, and
  you decide whether to send it. Nono never sends it by itself.
- The Task, Models and Workbench screens carry their own tips.

When a reply fails or a step is refused, Nono can show a cue with **Look into it**, **Explain it** or **Later**
instead of a tip. After a reply finishes while the window was away, it says what changed: files changed and steps
that failed.

### Checks and the check command

Nono reads the project's own files at the root to find how the project is checked. A `package.json` comes first:
the first script named `check`, `test` or `lint` is offered through the package manager the lockfile names —
`pnpm-lock.yaml` gives `pnpm`, `yarn.lock` gives `yarn`, `bun.lock` or `bun.lockb` gives `bun`, and npm otherwise.
Then `[tool.pytest]` in `pyproject.toml` gives `python -m pytest`, a `[package]` in `Cargo.toml` gives `cargo test`,
`check` or `test` in `Makefile` or `justfile` gives `make check`, `make test`, `just check` or `just test`, and a
`check` or `test` task in `deno.json` gives `deno task check` or `deno task test`.

The offer reads **The checks are {command}. Run them?** and the button runs the command in the Workbench terminal,
where you can watch and stop it. The offer appears even when no model is loaded.

### Other chats

While the window is hidden, Nono keeps count of what happened in the chats you are not looking at. A chat that
finished an answer says **A chat finished while you were away.** (or **{0} chats finished while you were away.**).
A chat that waits for your answer shows a count beside the face and in the button's own label, and its cue opens the
chat that has waited longest. If Nono is hidden, a dot on the chat header's switch shows that something waits.

### Waits left behind

A card or a question in another chat counts as waiting only while someone can still answer it. A chat that is
archived is left out, and so is one whose card or question has not changed for 24 hours: that run is gone, and
counting it would keep the cue up for good. When no chat is left, Nono says nothing.

### Answering from the bubble

When a helper asks one question and offers between one and four choices, the cue carries the choices as buttons in
the bubble. One click sends that answer. Anything else — more than one question, more than four choices, or an
answer you have to write — stays in the card, where the whole question and your own words have room.

## Sounds

When **Retro sounds** is on (Settings → General), a change of expression that has something to say makes a short
sound: **Oops** plays the error sound, **Annoyed** the warning, **Waiting** the information sound, **Done** the
success sound and **Sad** the stop sound. The ambient faces stay quiet: **Curious**, **Happy** and **Thinking** make
no sound.

The first face drawn after the app opens is silent, and so is a hidden face, a face during silence, and the return
from hidden. Retro sounds are off until you turn them on; the button beside the switch plays a sample.

## Putting a cue off

A cue has **Later**. The cue goes away for 10 minutes and then comes back by itself, still in its place in the
order: snoozing the one on screen hands the turn to the next cue, and the one you put off does not drop to the end.
The wait is kept in this browser for the cues you put off, and **Reset Nono** clears it.

**Silence for an hour** and **Quiet hours** hold back every cue and tip except two: a reply that failed and a
question waiting for your answer stay, because you are the one who settles them. A tip that was open comes back when
the silence ends. **Hide this tip** is different from **Later**: it removes the tip for good until you show it again.

## Looking things up on the web

When the context asks for it, Nono can offer one web search. It is off by default: turn on **Look things up on
the web** in Nono settings to get the offer.

The offer comes when a reply failed with an error this chat does not know, when a newer version is mentioned, or
when a question asks for documentation or how something works. Nono shows the exact words it would search before
anything happens, and why it came.

The query is built from public words only. Code, paths, file names, addresses, links and quoted words are dropped
before the query is made, so private code never goes into a search engine.

The bubble is a proposal, not a search. **Search the web** writes `/research` with that query into the message box,
and the bubble then waits for **Send it**; you can edit the words or close the bubble. Nothing is sent and no
request leaves the computer until you send it. The reply to `/research` cites its sources, like every research
answer in the chat.

Every proposal is written in a local log, shown under **Web lookups** in Nono settings: the time, the kind, the
query and whether you sent it. The list never leaves this browser. **Clear** forgets it for good, and **Reset Nono**
clears it too.

## Project memory

Nono can remember a project between visits. It is off by default: turn on **Remember this project** in Nono
settings to use it. While it is on, Nono keeps, per project and in this browser only:

- the last failure and its cause: the error of a reply or of a step, and the engine's own details when it gave them;
- the decisions the app recorded: a follow-up suggestion you saved or dismissed, and a step you refused;
- the hot files: the paths the replies changed or read in the last 14 days, most touched first;
- the model that answered in the project last.

Nothing is sent anywhere. With the switch off, nothing is recorded and no notice comes; what was kept stays until
you forget it.

When you open a project whose last failure is still pending — no reply has finished cleanly after it — Nono offers
one notice: **Last failure in this project: … Ask about it?** The notice is said once per failure. Its **Ask about
it** button writes the remembered failure and its cause as a question into the message box, and the bubble waits for
**Send it**: you read the question and send it, or close it, and nothing is sent for you. **Hide this tip** stops
this offer for good.

**Project memory** in Nono settings lists what is kept for every project: the model, the hot files, the last failure
and its cause, and the decisions. **Forget** removes one project, **Forget all** removes them all, and **Reset Nono**
forgets the memory too.

## Diagnosis from history

When a reply fails again, Nono can say whether the same kind of failure happened before in this project, what its
cause was and what worked then. It is off by default: turn on **Explain failures from history** in Nono settings.

While it is on and a reply fails, Nono compares the failure with:

- the project's own chats: earlier failures with the same short signature, and a later reply that finished cleanly
  after one of them;
- the last check run for the folder, with its command and result: a run that passed after an earlier failure is a
  fix, and any run is named as a source;
- your local web lookup log: a lookup you sent whose query names the same failure is named as a source with its
  query. If no lookup matches and **Look things up on the web** is on, the bubble says a lookup may still help,
  through the same offer.

The failure is matched by its error name and a few ordinary words, never by private text alone. The bubble reads
**This happened before (Nx). Cause: …. What worked then: …. Sources: …** and names each source with its own data:
history and how many times, or the chat it came from; the check run with its command and result; or the web lookup
with its query. When no fix is recorded, it says so instead of guessing. No source is invented and no page address is
made up: a web source is only a lookup you already sent.

The failure cue stays first in the queue; the diagnosis opens beside it once per failure, and **Next** walks between
them. **Ask about it** writes the finding and its sources into the message box as a question, and the bubble waits
for **Send it**: you send it or close it, and nothing is sent for you. With the switch off, the plain failure cue is
exactly as before.

## Anticipation

Nono can warn about trouble before it lands. It is off by default: turn on **Anticipate problems** in Nono settings.
While it is on, four low-priority cues sit in the queue after what the answer did (changed files) and before a long
answer. None of them opens by itself: you click the face, and **Next** walks the cues. Each one has its own button.

- **Context about to fill**: when the last reply left the context window at 75% or more, the cue reads **The context
  is N% full. Summarise the older messages?** and its button writes `/compact` into the message box. The context
  tips that already existed (75% and 90%, with **Compact**) stay as they are.
- **Checks not run after changes**: when the last reply changed files, the project has a check command (the same
  detection described under **Checks and the check command**) and no check run exists for this folder yet, the cue
  reads **Files changed and the checks have not run. Run them?** and its button runs that command in the Workbench
  terminal. A run that is older than the change keeps its own **Run the checks again** cue, so the two never both
  appear.
- **Dependency with a security notice**: when the project's `package.json` pins a public dependency to a concrete
  version, Nono asks for that package and version only — never a path, a file, the project name or any code —
  through the app's own host, which asks the public OSV database (osv.dev). When an advisory answers, the cue names
  the package, its version, the advisory id and its public address, and its button writes `/research` with the
  package, version and advisory id into the message box, so the search and its sources stay yours to send. The
  answer is cached in this browser for a day; a lookup that fails or finds nothing says nothing. Ranges, links and
  tags (`workspace:`, `file:`, `latest`) are skipped, and at most 12 dependencies are checked, 8 lookups at a time.
- **Wait left behind**: a proposed card or helper question in another chat that nobody settled for more than 24
  hours is dropped by the waiting count on purpose (see **Waits left behind**). With this switch on, Nono names the
  oldest one once: **A question in {chat} has waited over a day.**, and **Go to that chat** opens it. Archived
  chats and the chat on screen are left out.

A dependency notice is told once per package and version, and a wait once per wait: after you act on the cue it does
not come back. **Reset Nono** forgets both and clears the advisory cache. With the switch off, none of these cues is
built and no advisory lookup is made.

## Notice log

Nono can keep a local log of its notices to prune and order them. It is off by default: turn on **Keep a local notice
log** in Nono settings. With the switch off nothing is recorded and the tip rotation works exactly as before.

With the switch on, the log records one entry per notice — a tip by its sentence, a cue by its id, an offer by its
kind — with how often it was shown, used, put off (**Later**) or closed (**Hide this tip**, the close button or a
dismissed cue). Nothing else is written: no message text, no file names, no identifiers and no telemetry of any kind.
The log stays in this browser's local storage.

The log has two jobs. It orders the tip rotation so a tip that was acted on comes before one that keeps being put
off, and it lets a notice that was put off or closed twice without ever being used rest for 14 days. Entries that
have not changed for 90 days are pruned, and the tip then rotates like a fresh one.

**Notice log** in Nono settings lists every entry with its counts (showed, used, put off, closed) and its last time,
best-ranked first. **Clear** forgets the whole log, and **Reset Nono** clears it too.

## Settings

Open **Settings → Reading & focus → Nono settings** (the **Configure Nono** button). The dialog scrolls and holds:

- **Show Nono**: hides or shows the face.
- **Quiet Nono**: keeps Nono still — no blinking, no looking around, and no breathing while an answer arrives. It does
  not silence tips.
- **Look things up on the web**: lets Nono offer one web search for an unknown error, a newer version or a
  documentation question. Off by default; it only proposes, and you send.
- **Remember this project**: keeps the last failure and its cause, the decisions you made, the hot files and the
  model used for this project, in this browser only. Off by default; it sends nothing.
- **Explain failures from history**: when a reply fails again, compares this project's past chats, the last check
  run and the local web lookup log to say what happened before, the cause and what worked, with its sources. Off by
  default; it reads only what is already on this computer.
- **Anticipate problems**: warns before trouble: a context about to fill, changed files with no check run since, a
  public security notice for a dependency, or a wait left behind in another chat. Off by default; the advisory
  lookup sends only a public package name and version.
- **Keep a local notice log**: records which notices were used, put off or closed, and how often, in this browser
  only, so Nono can order and prune them. Off by default; nothing is sent.
- **Put Nono back**: sends a dragged Nono back to the edge.
- **Silence for an hour**: stops tips and comments for an hour and keeps the face. The button then reads
  **Resume Nono** and the hint shows the time it comes back.
- **Quiet hours**: no tips between **From** and **To**. Leave both empty to turn it off.
- **Corner**: **Bottom** or **Top**.
- **Reset Nono**: forgets the tips you hid or used, what it said, the cues you put off, the web lookups it
  proposed, the project memory it kept, the notice log and where it sits, and puts every preference back.
- **Every tip**: each tip with its own **Hide this tip** or **Show this tip** switch. A hidden tip is never shown again.
- **Web lookups**: every proposed search, with its time, its kind, the query and whether you sent it, and **Clear**
  to forget the list.
- **Project memory**: what Nono remembers about each project, with **Forget** for one project and **Forget all**.
- **Notice log**: which notices Nono used, put off or closed, with their counts, last time and **Clear**.
- **Expressions** and **The moments**: every face and moment above, with a hint for when it comes. Point at a tile or
  tap it to see the expression.

Nono's preferences (show, quiet, hidden tips, silence time, quiet hours, corner and place, web lookups, project
memory, failure explanations, anticipation, notice log) and its notes (what it already said, the tips it hid or
used, the cues it put off, the web lookups it proposed, the project memory it kept, the advisory cache and the
notice log) are stored in this browser's local storage, not in the profile's app settings.

## On Android

The Android app shows the Nono face in the chat while a reply loads or streams: the amber face twists beside
**Thinking…** until the reply ends. It does not show tips or carry the desktop settings. See the
[Android app guide](ANDROID.md).

## What Nono is not

Nono is an interface feature, not a model. It does not answer questions and does not call a provider by itself. It
never searches the web on its own: with the switch on, it only proposes the exact public words, and the person sends
the request, which runs the chat's own `/research` with its sources. The only request its anticipation makes is the
advisory lookup: with **Anticipate problems** on, the app's host asks osv.dev about one public package name and
exact version from the project's `package.json`; nothing else from the project goes with it. Its tips, its place,
its lookup log, its project memory, its notice log and its advisory cache are local to the window. See
[SAFETY.md](SAFETY.md) for what the app keeps on this computer.
