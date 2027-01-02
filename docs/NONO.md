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

## Screen readers

Nono keeps a live region on the page before any bubble opens, so a screen reader hears the sentence of every bubble
when it appears. A failed reply interrupts at once; a tip and the other cues wait for a pause in the reading. Closing
the bubble clears the region. The face has its own name and says in words when something needs attention, the bubble
closes with Esc, and the keyboard goes back to the face.

With motion reduced, the eyes stop travelling and the face keeps its pose; **Quiet Nono** stops every movement.
Neither silences the retro sounds, which have their own switch.

## Voice notices

Nono can say a few short notices out loud, and it does nothing until you turn it on in its settings (off by default).
Only short notices are spoken: **All done**, **That did not work**, **Waiting for you**, **Checks failed**, **Long task
finished** and **Connection lost**. Tips, cue sentences and answers are never read aloud. The last two are off until
you turn them on; every notice has its own switch under **Spoken notices**.

The voice uses only the speech voices installed on this computer. It never chooses a network voice, never calls a
service and never uses the microphone. The childlike character comes from a higher pitch, a slightly quicker rate and
a lighter local voice when the system has one; how young it sounds depends on the voices the system has. **Voice**
picks another local voice or leaves **Automatic**, and **Voice tune** sets **Voice volume**, **Voice tone** and **Voice
speed**. The dialog waits for the voice list to arrive before it says no voice is available, and it names the voice it
uses. The notice buttons read the six short notices, and **Play voice sample** reads one of them. When no voice from
this computer is available the dialog says so.

The voice stays quiet while Nono is hidden, during **Silence for an hour** and during **Quiet hours**, and it says
nothing for the first moment after the app opens. **Reset Nono** turns it off again. If a screen reader already reads
Nono's live regions, keep voice notices off so the same news is not heard twice.

## Settings

Open **Settings → Reading & focus → Nono settings** (the **Configure Nono** button). The dialog scrolls and holds:

- **Show Nono**: hides or shows the face.
- **Quiet Nono**: keeps Nono still — no blinking, no looking around, and no breathing while an answer arrives. It does
  not silence tips.
- **Voice notices**: says the short notices out loud, using only the voices installed on this computer. Off by
  default; it stays quiet in quiet hours and while silenced.
- **Play voice sample**: reads one short notice with the local voice, or says that this computer has none.
- **Voice**: picks a local voice, or leaves **Automatic** for the lightest voice in the language.
- **Voice tune**: sets **Voice volume**, **Voice tone** and **Voice speed**.
- **Spoken notices**: turns each moment on or off; the two newer notices start off.
- **Put Nono back**: sends a dragged Nono back to the edge.
- **Silence for an hour**: stops tips and comments for an hour and keeps the face. The button then reads
  **Resume Nono** and the hint shows the time it comes back.
- **Quiet hours**: no tips between **From** and **To**. Leave both empty to turn it off.
- **Corner**: **Bottom** or **Top**.
- **Reset Nono**: forgets the tips you hid or used, what it said and where it sits, and puts every preference back.
- **Every tip**: each tip with its own **Hide this tip** or **Show this tip** switch. A hidden tip is never shown again.
- **Expressions** and **The moments**: every face and moment above, with a hint for when it comes. Point at a tile or
  tap it to see the expression.

Nono's preferences (show, quiet, voice notices, hidden tips, silence time, quiet hours, corner and place) are stored
in this browser's local storage, not in the profile's app settings.

## On Android

The Android app shows the Nono face in the chat: the amber face twists beside **Thinking…** while a reply loads or
streams, shows its green check eyes beside **Done** for a moment when the reply ends, and shows two red crosses on
the error line when a reply fails. It has an idle face and no waiting face: the phone chat has no approvals or
helper questions. With Android's **Remove animations** setting on, the face keeps its pose and stops moving.
**Thinking…**, **Done** and the error line are live regions announced by TalkBack, and the face names its state
wherever no visible text already says it. The phone shows no tips, and its settings are simpler than the desktop
ones. See the [Android app guide](ANDROID.md).

The phone has its own **Voice notices** switch in **Settings → Appearance**, off by default, with a **Play voice sample**
button. It uses only a local Android text-to-speech voice, never a network voice or the microphone, says the same
short notices for the moments the phone has (**All done** and **That did not work**), and stays quiet in silent or
vibrate mode and while TalkBack is on. The desktop voice picker and tune controls stay on the desktop.

## What Nono is not

Nono is an interface feature, not a model. It does not answer questions, does not call a provider, and does not send
anything to a server. Its voice, when turned on, is made by the computer's own speech voices, with no network voice
and no microphone. Its tips and its place are local to the window. See [SAFETY.md](SAFETY.md) for what the app keeps
on this computer.
