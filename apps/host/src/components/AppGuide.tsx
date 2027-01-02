import { useState } from 'react';
import { Icon } from './ui';
import { currentLanguage, tr, trId } from '../lib/i18n';
import { GUIDE_TRANSLATIONS } from './AppGuide.i18n';

/**
 * The app's own manual, opened from Settings.
 *
 * One row per thing a person can see or press: what it does, and how or when to
 * use it. It is written for the screen it describes — the labels here are the
 * same words the buttons carry — so it reads as an answer to \"what is this?\"
 * rather than as a tour.
 */
type GuideItem = { name: string; text: string; catalogId?: string };
type GuideSection = { id: string; title: string; intro?: string; items: GuideItem[] };

const FOLDED_KEY = 'nostroma.settings-guide.folded.';

/** Whether the section was left folded in this window's storage. */
function isFolded(id: string) {
  try { return localStorage.getItem(FOLDED_KEY + id) === '1'; } catch { return false; }
}

/** One small flag per section, so opening and folding need no list to parse. */
function rememberFolded(id: string, folded: boolean) {
  try {
    if (folded) localStorage.setItem(FOLDED_KEY + id, '1');
    else localStorage.removeItem(FOLDED_KEY + id);
  } catch { /* Private mode: the sections still fold for this visit. */ }
}

/** The English rows are the source; the test of the translations reads them. */
export const GUIDE: GuideSection[] = [
  {
    id: 'around', title: 'Getting around', intro: 'The frame every screen shares.', items: [
      { name: 'Sidebar', text: 'The column on the left lists your workspaces, their chats, the task tree and the fixed destinations at its foot. The control at its top folds it into a rail of icons; the same rows stay, in the same order, with their names in a tooltip.' },
      { name: 'New chat', text: 'Starts an empty conversation in the workspace you are in. It appears in the list under that workspace as soon as it has a message, and its title comes from what you asked.' },
      { name: 'Search chats', text: 'The magnifier beside Workspaces opens a field that filters the chat list by title as you type. The × closes the field and brings the list back; Escape does the same.' },
      { name: 'Workspace name', text: 'Click a workspace to fold or unfold its chats. The ⋯ beside it renames the workspace, starts a chat there, opens its project settings, shares its chats as Markdown, connects a Git remote, archives it, sets a colour, or removes it from the sidebar. Removing never deletes the folder or its files.' },
      { name: 'Chat rows', text: 'Click a row to open that conversation. Right-click it, or use its ⋯, to rename, pin, archive or delete the chat. A focused row also answers the Delete key with the same confirmation. Archived chats stay findable with Show archived chats and can be unarchived from the same menu.' },
      { name: 'Task tree', text: 'Under Workspaces, Task board and each scheduled task. The pencil opens a task for editing, the trash deletes it, and a clock beside a name means the task is switched off. A dot means it needs attention.' },
      { name: 'Fixed destinations', text: 'Monitor, Models, Workbench, History, Settings, the current profile and Quit sit at the foot of the sidebar and never move away while the chats above scroll. Each one opens its screen or, for Workbench, the dock on the right; History opens the notices that have already gone. Skills, Profiles and this guide are panels inside Settings.' },
      { name: 'Model chip', text: 'The last row shows the engine state: the dot and the line say whether the model is ready, loading, busy or not loaded, which version and graphics card it uses, and which chat is working elsewhere. The model picker in the message box names the active model; click this row to open Models. The eject button beside the row, labelled Unload model, frees the loaded model from memory.' },
      { name: 'Command palette', text: 'Ctrl+K (Cmd+K on a Mac) opens one field over your chats, screens and actions. Start a line with > to search commands only, # for conversations, or @ for workspaces. Enter runs the highlighted row.' },
      { name: 'History', text: 'Notices appear one at a time above the conversation, so they never cover it or the message box. When a notice leaves, the History row at the foot of the sidebar opens the list so you can read it again. The row appears when there is a notice to keep, and the number beside it says how many are saved. Clear history removes the saved notices and closes the dialog.' },
      { name: 'Focus mode', text: 'Ctrl+Shift+F (Cmd+Shift+F) hides the sidebar, the bars and the readings so only the conversation and the message box remain. Escape, or the button at the corner, brings the rest back.' },
      { name: 'Keyboard shortcuts', text: 'Ctrl+/ (Cmd+/) lists every binding. The same list can be edited in Settings, under Keyboard shortcuts, so a combination that clashes with another app can be changed.' },
      { name: 'Tour with Nono', text: 'Plays the first-run tour again. Nono shows each area of the app, and you can skip it at any time. It also opens from Settings → App guide.' },
    ],
  },
  {
    id: 'chat', title: 'Chat', intro: 'The conversation, the box you write in, and what the reply can carry.', items: [
      { name: 'Message box', text: 'Type your message; Enter sends it and Shift+Enter starts a new line. What Enter does while an answer is still being written is chosen in Settings, under While an answer is being written.' },
      { name: '+ (Add or open)', text: 'One menu for everything you can put beside a message: files or photos, a folder as the project to work in, a file to open in the preview, and the list of slash commands. Attachments show as chips above the box and are sent with your next message; the × on a chip removes it.' },
      { name: 'Microphone', text: 'Dictates into the message box (Ctrl+Shift+D). It stops when you stop talking or press it again; the text lands where the cursor was.' },
      { name: 'Mode', text: 'Build runs the tools the assistant needs. Plan asks for a written plan first, which you approve before anything runs. Mission gives full access without asking, and the message starts a goal that keeps working until it is done. Bypass permissions runs connected tools without asking at each step — use it when you trust the task and want it to finish unattended.' },
      { name: 'Coding agent runtime', text: 'New chats use Nostroma’s own coding loop. The installer does not include the optional DeepSeek Harness runtime; to use it, build the installer with the Harness overlay (or install the component separately), set NOSTROMA_AGENT=harness and restart Nostroma. Without that variable (or with NOSTROMA_AGENT=own) and after a restart, new chats return to the own loop. Existing chats keep the runtime recorded for them.' },
      { name: 'Skills', text: 'Which skills are switched on for automatic use. The number beside the name is how many are on; opening it lists each one with its own switch, so a skill can be turned off for one stretch of work without leaving the chat.' },
      { name: 'Reasoning effort', text: 'How long the model may think before it answers, and the budget for that thinking. Off answers at once; higher efforts suit hard code and long plans. With an API model the provider’s own default is used instead.' },
      { name: 'Model picker', text: 'Shows what will answer: a local model (Local) or an API model. This is the main place the active model is named; the sidebar chip keeps only the engine state and version. Opening it lists the models that can answer now, a way to Models for the rest and, while a local model is loaded, Unload model to free its memory without deleting the file. Switching mid-chat changes who answers the next message; earlier replies stay as they were. Each reply from the assistant shows the model that wrote it above the text.' },
      { name: 'Model summary', text: 'The box at the top of an empty chat shows the engine state, the engine that serves the model and its context window; the model picker in the message box is where the active model is named and changed. With nothing loaded it offers Choose a model, which opens the Models page.' },
      { name: 'Nono', text: 'The assistant beside the message box: its eyes follow what the chat is doing, it twists while an answer arrives, and it nods in green when the answer ends. Click it for the next tip; drag it to move it; right-click it to hide it. The halo and bulb mark that it has something to say. Each tip can be hidden with Undo, and its settings are under Appearance → Reading & focus → Nono settings.' },
      { name: 'Send and Stop', text: 'Send shows only its icon; its name is in a tooltip. It posts the message and its attachments. While an answer is being written the same button is Stop: it ends the reply where it is and keeps what has arrived. In a narrow window Stop shows only its icon too.' },
      { name: 'Slash commands', text: 'Typing / in the message box opens the commands the app understands, such as /compact to summarise an old conversation and /time-skip to try a change on a copy. The list filters as you type; Enter runs the highlighted one.' },
      { name: 'Message actions', text: 'Hover a message for its actions. Copy takes the whole text. Ask again re-runs the last reply, replacing it. Continue asks for another turn from the newest reply. Quote carries a message into your next prompt. Branch from here copies the conversation up to that point into a new chat, leaving the original untouched. On your own message, Edit and ask again puts the text back in the box and re-sends it.' },
      { name: 'Tool cards', text: 'Each call the assistant makes appears in the transcript with what it ran and what came back. In Manual mode a call that changes something waits for Approve or Deny; the card then shows the result in the same place, so the conversation reads in order.' },
      { name: 'Plan cards', text: 'A reply that proposed a plan shows it as a card: the steps, what each one touches, and a button to start it. Starting a plan hands the steps to the same conversation, one after another.' },
      { name: 'Chat tabs', text: 'Chats you open stay as tabs along the top. The ⋯ lists every open tab, and the × on a tab closes the tab, not the chat: the conversation stays in the sidebar.' },
      { name: 'Workbench toggle', text: 'Opens the dock on the right. The badge on it counts errors the page in the dock hit, so a broken preview is visible without watching it.' },
      { name: 'Theme switch', text: 'Switches between light and dark for the whole window. The full set of themes, including Matrix, Solarized and E-ink, is in Settings under Appearance.' },
      { name: 'Chat options', text: 'The ⋯ at the right of the bar opens Response settings, the same sampling drawer as the model’s temperature and friends, and Download session log, which saves the whole conversation as a text file.' },
      { name: 'Learn a skill', text: 'Turn this conversation into a saved skill' },
      { name: 'Restore files', text: 'Put back a file the assistant changed, or open Review changes on a turn to keep or reject each block of its diff' },
      { name: 'Not copied for undo', text: 'An undo copy can use up to 64 MB. A single file over 8 MB is listed in the undo copy, but it is not copied, so that file cannot be undone.' },
      { name: 'Some files were not saved.', text: 'A restore point can list a file it did not save. The dialog names the files that cannot be put back; the other files still go back. The point is marked incomplete.' },
      { name: 'Jump to latest', text: 'When you scroll up through a long answer a small button appears at the bottom; it returns to the newest message. It also signals when a reply finished while you were reading further up.' },
      { name: 'Readings under the box', text: 'One chip, opened for its detail: how full the context window is, what this chat has used in and out, and where the time went — thinking, writing and tools. Once the window is mostly full it offers Compact conversation. It appears after the first reply, when there is something to measure.' },
      { name: 'Subagents', text: 'The button beside the readings lists the helpers this conversation started and what state each is in. Opening it shows one row per helper; a failed one opens the details the host recorded.' },
      { name: 'Project actions', text: 'The button beside the readings opens actions for the project this chat is in. General audit asks the assistant to review the project, run its tests, type checks, linter and build, fix real errors and report what it found and changed; it does not commit or push. Save changes lists the pending files, shows their changes and saves the chosen ones in a commit, with a message you write. Push changes sends the saved commits of the current branch to origin after you confirm. Nothing runs until you press its button.' },
      { name: 'Vitals', text: 'Three percentages for this computer — processor load, graphics card use and system RAM. While a model runs they come from the engine; when none is loaded, the processor and memory figures come from the host’s own sample, and the card figure comes from the driver when it answers. A reading the driver does not give shows a dash, not a zero. The caret folds the row to one word.' },
    ],
  },
  {
    id: 'workbench', title: 'Workbench', intro: 'The dock on the right, with its tools on a rail, opened from the sidebar or the chat’s own toggle.', items: [
      { name: 'Live', text: 'The page or site the conversation is building, served from the project folder. Reload redraws it, and Following project keeps it on the file you are editing.' },
      { name: 'Start dev server', text: 'The Start dev server button appears when the project package.json has a dev script, and opening the Workbench starts it on its own. It runs that script, shows its output under the preview, waits until the local address answers, and points the preview at that address. Stop dev server ends it; changing project or closing the Workbench also ends it.' },
      { name: 'Run', text: 'The sampling the model answers with: Temperature, Top-p and Max output tokens. Save writes them to the engine and the next request uses them; Reset defaults puts the recommended values back.' },
      { name: 'Project bar', text: 'The row over the preview: reload the page, show or hide its code, export the whole project as a ZIP file, and publish the project to GitHub. Publishing creates the repository and pushes the folder.' },
      { name: 'Preview size', text: 'Desktop, Tablet or Phone. The page lays out at that device’s width and is scaled down to fit the dock, so the whole page is visible.' },
      { name: 'Terminal', text: 'A shell that starts in the project folder. Commands run there, in the workspace, not in the app’s own folder, so build output and logs stay with the project.' },
      { name: 'Browser', text: 'A browser inside the window: type an address, move back and forward, and open the page outside when it needs a full browser. Useful for checking a local preview at the address the project prints.' },
      { name: 'Files', text: 'The workspace as a tree. Click a file to preview it beside the chat, Refresh files to read the folder again, and Add folder or Add from GitHub to bring another project in. The tree also marks files the assistant has changed.' },
      { name: 'Resize and close', text: 'Drag the dock’s left edge to widen it; the width is remembered. The close control at its top puts it away, and the same toggle in the chat brings it back.' },
    ],
  },
  {
    id: 'models', title: 'Models', intro: 'What can answer, and how it gets here.', items: [
      { name: 'Otros modelos GGUF', text: 'The Otros modelos GGUF button on Models opens other GGUF models that run on their own optional engine. Without a vision projector they use text only; choose “Vision projector (optional)” before Download, or keep one mmproj file beside a local model, to let the model read pictures in chat and through the API. Structured output is never offered. When no compatible engine is available the area says “Not available on this computer yet” and offers no Download or Load. Search or paste a repository to see its license and files, or choose “Use a local GGUF file…” to add files you already have. Files marked “not verified for text chat” are not recommended. Each installed model has Load or Unload, Settings and Remove; Settings holds Context, CPU or GPU, and Engine version with “Newest (automatic)”, the retained previous version, and any version pinned by the model. Choosing or loading a model never updates the engine. Loading a model that has a newer engine failure names the version; to go back without downloading, pick the previous version, or press “Use newest (clear pin)” when the pinned version is missing for the chosen backend. A loaded generic model appears in Monitor with only its real figures, and missing figures show as “—”; pictures are offered in chat only when its vision projector is loaded. At the top, Recommended lists GGUF models that Nostroma chose and verified, each with a Download button; the Hugging Face search stays below. The note of each model follows the interface language. Above the list, the Tag selector (All tags, or one model tag: chat, code, small, vision, reasoning) filters it, and the Order selector (Recommended, Fits this PC first, Smallest first) sorts it. When the hardware report is known, each row also says Fits in memory or Needs more memory.' },
      { name: 'Model family', text: 'The title at the top of Models opens the list of model families. Choosing one shows its versions in the table. A model from the update feed appears after the built-in families; when the installed engine cannot run it, the menu lists it with the plain reason and does not offer it.' },
      { name: 'Model search', text: 'The search box above the version table looks through every model and version by name, family, size or exact model ID. The lists filter by size, family and status (downloaded, fits on this PC or may run slower), and sort by catalog order, download size or name. Choose a result to open that model and version in the table; Clear filters returns to the plain list. The model catalog does not include creation dates, so there is no date filter.' },
      { name: 'Version table', text: 'The versions of the chosen model family sit in one table with four columns: Version, Size, Memory and Fit. Size is the download; Memory is the RAM and graphics memory it needs; Fit says Fits or may run slower, with how much is read from the SSD. The recommended and downloaded versions come first, More versions opens the rest, and the selected row is marked. Under the version name, each row shows the base model and its exact model ID. Use your own GGUF… below the table picks a local file instead. Hover over a version, or focus it with the keyboard, to see a tooltip about what it is good for and its trade-offs.' },
      { name: 'Conversation context', text: 'The Conversation context menu under the version table sets how much text the model can see at once. Most families offer 8K to 512K and open at 128K. A model with its own context limit offers only that size: Nostra1-Tiny offers 4K.' },
      { name: 'Load', text: 'Reads the model into the graphics card and makes it the one that answers. Loading replaces whatever was loaded; the app asks first when the model is larger than the card and would spill into system memory.' },
      { name: 'Unload', text: 'Frees the card without deleting the file. Do it when another program needs the memory; the model stays in the list and loads again in seconds.' },
      { name: 'Too large', text: 'A model that cannot fit this card even with its spare memory. The row still offers a load so nothing is hidden, but it asks first and names the cost, because the reply will be slow rather than impossible.' },
      { name: 'Downloads', text: 'Each download names its size and roughly how long it will take on this connection. A download can be paused and resumed; the file is checked when it finishes, and a partial file is not offered as a model.' },
      { name: 'API models', text: 'Providers you added under Models provider appear here as models with an API mark. They answer without loading anything into the card, and they bill the provider’s account, not this machine.' },
      { name: 'Model folder', text: 'Where model files live. It can be moved in Settings → Storage; the list follows the folder, so an external drive can hold the models and the app still sees them.' },
      { name: 'Qwen4 35B A3B', text: 'A model with its own engine, listed after the other built-in families. All 22 Unsloth quantizations are offered, from UD-IQ1_S (21.3 GB) to UD-Q8_K_XL (62.3 GB); UD-Q4_K_XL and Q8_0 are the measured sizes. Installing it downloads its own engine for this computer from the signed feed. It runs text only, with no draft layer, up to 128K context.' },
    ],
  },
  {
    id: 'engine', title: 'Engine and tuning', intro: 'The program that runs the model, and the settings it is started with.',     items: [
      { name: 'Tune model', text: 'Measures engine settings on this computer and keeps the fastest ones. It is on Models for a downloaded model. A model with its own engine for its model shape, such as Nostra1-Tiny, has no settings to tune: Tune model says so, measures nothing and changes nothing.' },
      { name: 'Native engine settings', text: 'The parameters this machine’s engine understands, grouped by what they affect (Responses, GPU and memory, Serving, Image reading, Tools, Recovery). Values left blank use the engine’s own defaults, and the ones that differ from the recommended set are counted at the top. It is on Models, outside Expert mode: Tune model gives a fast set, and this panel lets you change the parameters yourself.' },
      { name: 'Parameters, JSON, MCP tools', text: 'Three ways into the same settings: the labelled fields, the raw JSON for flags with no field, and the list of local programs and HTTP tool servers the engine may call. All three edit one configuration, so a change in one shows in the others.' },
      { name: 'Search parameters', text: 'Filters the labelled fields by name or group. It narrows what is shown, never what is saved.' },
      { name: 'Context size', text: 'How much of the conversation the model can hold at once. A larger window fits longer chats and takes more memory; a smaller one leaves memory for the model itself. The chat’s context chip reports against this number.' },
      { name: 'GPU layers', text: 'How much of the model runs on the graphics card. All of it is fastest; fewer layers move part of the work to the processor and slow it down, which is the way to fit a model that is slightly too large.' },
      { name: 'Saved settings', text: 'A named set of engine settings can be saved and applied again, so a fast configuration for one kind of work and a careful one for another do not have to be retyped.' },
      { name: 'Restart engine', text: 'Stops and starts the engine with the settings as they are now. A model that was loaded is loaded again afterwards; the conversation is not touched.' },
      { name: 'Engine install and update', text: 'The engine is installed for this machine’s graphics card, and updates are offered when a newer build exists. Until an engine is installed the app runs a simulated engine, labelled as such wherever it is used.' },
    ],
  },
  {
    id: 'skills', title: 'Skills', intro: 'Instructions the assistant applies by itself when your message matches. You manage them in Settings → Skills.', items: [
      { name: 'The list', text: 'One row per skill with its name, its description and the workspace it is limited to, under group heads: Recommended, Built-in, Added and What Nono remembers. A skill that has never run says Not used, which is the quickest way to spot one whose triggers are too narrow.' },
      { name: 'Search skills', text: 'Filters the list by name and description as you type. It is a filter only: the skills themselves are unchanged by searching.' },
      { name: 'Available in (All workspaces / one)', text: 'All workspaces lets the skill apply everywhere. One workspace narrows it to that project, so a rule about its conventions does not follow you into another project.' },
      { name: 'New skill', text: 'Writes a skill here: a name, a description, the words or situations that should trigger it, and the instructions themselves. The instructions are what the model reads when it applies, so they are written as directions, not as a summary.' },
      { name: 'About this skill (?)', text: 'Explains what the skill does and when it runs, with its trigger phrases. The instructions themselves are in its editor.' },
      { name: 'Add skill', text: 'Brings in a skill from a folder or a file on this computer, for skills written elsewhere. Community lists skills published for Nostroma and installs the one you pick.' },
      { name: 'Editing and deleting', text: 'A skill can be edited at any time; the change applies from the next message. The list follows the skills folder, so a skill removed from that folder leaves the list; the app keeps no second copy.' },
    ],
  },
  {
    id: 'tasks', title: 'Tasks', intro: 'Work that runs on a schedule, with or without you watching.', items: [
      { name: 'Board and list', text: 'The board groups tasks by what they need from you; the list is the same tasks in schedule order. Both open the same editor, so the view is a preference rather than a different set of tasks.' },
      { name: 'New task', text: 'A task is a prompt, the folder it works in and when it runs. Writing it is the same as writing a message: say what done looks like, because nobody will be there to answer a question.' },
      { name: 'Schedule', text: 'How often the task runs — once, hourly, daily or on chosen days. The summary beside the field says the next run in plain words, so a wrong timezone or an accidental every-minute shows before it is saved.' },
      { name: 'Run now', text: 'Runs the task once, immediately, without changing its schedule. Useful to check a new task before leaving it to run on its own.' },
      { name: 'Enable, edit, delete', text: 'A clock beside the task means it is switched off: it stays in the list but will not run. The pencil opens it for editing, and the trash deletes it after a confirmation. A task that is running must be stopped before it can be edited or deleted.' },
      { name: 'Where results go', text: 'Each run keeps its own result: the answer, the files it changed and any error. Open the result from the task, or continue it in a new chat so the assistant keeps the same context.' },
    ],
  },
  {
    id: 'monitor', title: 'Monitor', intro: 'What the machine is doing while it answers.', items: [
      { name: 'Now', text: 'The top band says what the engine is doing right now: its phase, the loaded model and the card it runs on, and the three figures that move fastest. The bar under them shows how much of the reply is written. When nothing runs it says that it waits for a request. Each panel has its name written vertically in the left margin.' },
      { name: 'Speed', text: 'Generation and input speed are the two large figures. The graph beside them keeps the last minute of both, and hovering it reads the value at that moment. First token, reused cache and the number of requests sit under the graph, with the source of the figures beside the heading.' },
      { name: 'System health', text: 'Graphics card use, memory, temperature, power, context and cache in one panel. Each row has a bar and a mark for the card’s limit, so a reading near the limit shows before it becomes a problem. A value the card cannot report shows Unavailable, not a zero. Details opens the model, cache and MCP panels. Two line graphs under the rows keep the last minute of graphics card load and temperature.' },
      { name: 'Expert routing', text: 'A diagram of where the routed experts of recent requests came from: graphics memory, the PCIe link or the processor and system RAM. The three bars show the latest request and move while the model reads or writes; the small bars keep one column per finished request, newest on the right. Figures come from the engine when it reports where each lookup was served.' },
      { name: 'Recent requests', text: 'Every request is one row: time, state, output tokens and speed. Choose a row to open it: prompt and output tokens, reused tokens, the source of the figures and, when it failed, the error. All and Errors filter the list, and Show all adds the rest.' },
      { name: 'This computer', text: 'The strip under the requests shows processor use, system RAM, disk reads and the energy used since the app started. Each one comes from the same reading the health panel uses.' },
      { name: 'Cost', text: 'When an electricity price is set in Settings, Details under Model adds what the graphics card has cost since the app started. Leave the price empty and the cost stays hidden.' },
      { name: 'Screenshot', text: 'The camera at the top right saves the screen as a picture, with the model, the time and the same tables and figures.' },
    ],
  },
  {
    id: 'settings', title: 'Settings', intro: 'Every panel and what its fields decide. Settings opens as a full page from the sidebar, with an index on the left.', items: [
      { name: 'Appearance → General: Language', text: 'The language of the interface and of the assistant’s own wording. It applies at once; a language whose catalog has not been fetched yet shows English until it arrives.' },
      { name: 'Appearance → General: While an answer is being written', text: 'What Enter does when you send while a reply is still streaming. Wait leaves your text in the box; Send after the answer queues it; Interrupt stops the reply and sends yours now.' },
      { name: 'Appearance → General: Sound when work finishes', text: 'A short sound when a long answer or a task finishes, so a slow job does not need watching. A quick answer made while you are looking at the window stays silent; long work and work finished in the background chime.' },
      { name: 'Appearance → General: Retro sounds', text: 'Short retro sounds for clicks, menus, actions and Nono’s expressions. Off until you turn it on.' },
      { name: 'Appearance → General: Notify me when Nostroma needs an answer', text: 'A desktop notification when the assistant waits for an approval and Nostroma is in the background. It is what makes Manual mode usable while you work elsewhere.' },
      { name: 'Appearance → General: Minimise to tray', text: 'Closing the window keeps Nostroma running, next to the clock. Quit from the tray menu stops it. The setting takes effect the next time the app starts.' },
      { name: 'Appearance → General: App port', text: 'The port the window and the local address use. Leave it empty to let the app choose a free one (47831 when it is free). It takes effect on the next start, and changing it does not move your data.' },
      { name: 'Appearance → General: Electricity price', text: 'The price of one kilowatt-hour, used to show what a reply cost to run. Leave it empty to hide the cost everywhere.' },
      { name: 'Appearance → General: Keyboard shortcuts', text: 'Opens the binding editor. Each action can be given another combination, and a binding that clashes with an existing one is reported instead of silently winning.' },
      { name: 'Appearance → General: Start dev server automatically', text: 'When the Workbench opens on a project with a dev script, its server starts on its own. On by default; turn it off here to start the server only with the Start dev server button.' },
      { name: 'Appearance → Reading & focus: Font, Reading size, Spacing', text: 'The typeface, the size of the conversation text and how much air sits between lines. These change the conversation only; the interface keeps its own size.' },
      { name: 'Appearance → Reading & focus: Interface size', text: 'Scales all controls, menus and labels. Use it on a large screen or when the window is far away; reading size stays separate so growing one does not grow everything.' },
      { name: 'Appearance → Reading & focus: Appearance', text: 'The theme. System follows the computer; the named themes (Light, Dark, Matrix, Solarized, Norton Commander, E-ink) set it for Nostroma alone.' },
      { name: 'Appearance → Reading & focus: Background', text: 'The wall behind the conversation: the app’s own, a picture from the wallpapers folder, or one you choose. A picture is copied into the app’s folder, so moving the original does not break it.' },
      { name: 'Appearance → Reading & focus: Motion, Transparency', text: 'How much the interface animates, and whether surfaces are solid or let the wall through. Reduced motion also quiets the composer’s own transitions.' },
      { name: 'Appearance → Reading & focus: CRT effect', text: 'Scanlines and a soft vignette over the whole window, in every theme. On by default.' },
      { name: 'Appearance → Reading & focus: Focus reading, Show Nono, Quiet Nono', text: 'Focus reading is what focus mode leaves on screen. Show Nono hides or shows the assistant’s small companion. Quiet Nono keeps it still: no blinking, no looking around, and no breathing while an answer arrives. It does not silence tips; use Silence for an hour, Quiet hours or Hide this tip.' },
      { name: 'Appearance → Reading & focus: Nono settings', text: 'Opens a dialog that scrolls, with the controls for Nono, every expression it can make and every tip it has shown. The controls below sit inside the dialog.' },
      { name: 'Appearance → Reading & focus: Nono: Put Nono back', text: 'Sends Nono back to the edge of the chat after it has been dragged somewhere else.' },
      { name: 'Appearance → Reading & focus: Nono: Silence for an hour', text: 'Stops Nono from saying tips and comments for an hour, and keeps its face visible. While it is silent, the button reads Resume Nono and shows the time it comes back.' },
      { name: 'Appearance → Reading & focus: Nono: Quiet hours', text: 'Stops Nono from saying tips and comments between the From and To times, and keeps its face visible. Leave both empty to turn it off.' },
      { name: 'Appearance → Reading & focus: Nono: Corner', text: 'Chooses where Nono sits in the chat: Bottom or Top.' },
      { name: 'Appearance → Reading & focus: Nono: Reset Nono', text: 'Forgets the tips Nono hid or used, what it already said, the web lookups it proposed, the project memory it kept and where it sits, and puts every preference back where it started.' },
      { name: 'Appearance → Reading & focus: Nono: Look things up on the web', catalogId: 's10013', text: 'When an error is unknown, a newer version is mentioned or a question asks for documentation, Nono offers one web search. It shows the exact words first, never includes code, paths or addresses, and only searches after you write the request and send it.' },
      { name: 'Appearance → Reading & focus: Nono: Web lookups', text: 'Lists each search Nono proposed, with its time, its kind and whether you sent it, and offers Clear to forget them. Kept in this browser only.' },
      { name: "Appearance → Reading & focus: Nono: Remember this project", catalogId: 's10022', text: "Keeps the last failure and its cause, the decisions you made, the files you touched most and the model used for this project, in this browser only. Nothing is sent. Nono offers one notice when you open the project with a failure still pending." },
      { name: 'Appearance → Reading & focus: Nono: Explain failures from history', catalogId: 's10038', text: 'When a reply fails again, Nono compares this project’s past chats, the last check run and your local web lookups to say what happened before, the cause and what worked, with its sources. Local only, and off until you turn it on.' },
      { name: 'Appearance → Reading & focus: Nono: Anticipate problems', catalogId: 's10054', text: 'Warns before trouble: the context is about to fill, files changed and the checks have not run, a dependency has a public security notice, or a question has waited over a day in another chat. For the notice only the public package name and version are looked up. Off until you turn it on.' },
      { name: 'Appearance → Reading & focus: Nono: Keep a local notice log', catalogId: 's10066', text: 'Records which notices Nono used, put off or closed, and how often, in this browser only. Nothing is sent. Nono uses this log to order and prune its notices.' },
      { name: 'Appearance → Reading & focus: Nono: Notice log', text: 'Lists which notices Nono used, put off or closed, with their counts, last time and a Clear button. Kept in this browser only; no telemetry is sent.' },
      { name: "Appearance → Reading & focus: Nono: Project memory", text: "Lists what Nono remembers about each project: the model used, the hot files, the last failure with its cause, and the decisions you made. Forget removes one project and Forget all removes them all. Kept in this browser only." },
      { name: 'Appearance → Reading & focus: Nono: Every tip', text: 'Lists every tip Nono can show, each with its own Hide this tip or Show this tip switch. A hidden tip is never shown again.' },
      { name: 'Appearance → Reading & focus: Nono: Expressions', text: 'Every expression Nono can make: Idle, Curious, Thinking, Waiting, Done, Happy, Oops, Sad, Annoyed, and Has something to say for the halo and bulb when it has a tip or a question.' },
      { name: 'Appearance → Reading & focus: Nono: Moments', text: 'The eight moments Nono makes on its own: Blink, Sleep, Wink, Read, Writing, Checking, Search and Helper.' },
      { name: 'Appearance: Reset', catalogId: 's9541', text: 'Reset defaults under a section returns the fields in that section to their shipped values. Reset all settings does the same for Appearance, Reading & focus and General; the confirmation names what it leaves alone: chats, models, API keys and your privacy choice stay.' },
      { name: 'Models provider', text: 'The model connections and their keys. Each connection adds its models to the chat picker, where the model for a chat is chosen. A key is stored on this computer and never shown again in full; replacing it is a paste over the mask.' },
      { name: 'Tools', text: 'The local programs and HTTP servers the assistant may call as tools, each switched on or off. A tool reaches only the folders and addresses named in its own configuration.' },
      { name: 'Project checks', text: 'After the assistant changes a file, it runs the checks your project already defines and reads the result. On by default; turn it off in Settings → Tools. A turn that changes code cannot close as verified without a fresh passing check.' },
      { name: 'Editor diagnostics', text: 'After the assistant changes a TypeScript, JavaScript or Python file, the editor checks it and shows the errors. For Python it uses pylsp or pyright when one is installed. Each check runs in a read-only sandbox: it can read files but cannot write them. Off by default; turn it on in Settings → Tools. When no editor is found, the turn goes on and says so.' },
      { name: 'Automatic visual check', text: 'After the assistant changes a style or a page file, Nostroma opens the project page in the browser and adds a before picture and an after picture to the turn. It opens the index.html at the project root. Off by default; turn it on in Settings → Tools. When the browser or the page is missing, the turn goes on and says so.' },
      { name: 'Helper worktrees', catalogId: 's9989', text: 'When a turn starts helpers, each helper works in its own git worktree and branch, so their changes stay apart from the project and from each other. You then choose which helper’s changes to keep. Off unless you turn it on. It needs git and a clean project folder.' },
      { name: 'Helper commits', catalogId: 's10004', text: 'When helper worktrees are on, Nostroma commits the helper’s changes on its own branch when the helper finishes. Off unless you turn it on. A helper with no changes makes no commit, and a commit that fails leaves the files uncommitted.' },
      { name: 'Recommended coding tools', text: 'One button in the Tools settings turns on editor diagnostics, automatic visual check, helper worktrees and helper commits, and keeps the project checks on. Nothing is turned off. Each switch can still be changed on its own.' },
      { name: 'Structured plans', text: 'Lets the assistant write and update a plan in the shared plan panel while it works. Off by default; turn it on in Settings → Tools. Manual asks before the plan changes, and Plan mode refuses it.' },
      { name: 'GitHub', catalogId: 's9551', text: 'Connect GitHub opens GitHub\'s device page in your browser and shows a device code to enter on GitHub. The account belongs to this profile only. A personal access token is also available. Without either, everything else works; only the GitHub actions are unavailable.' },
      { name: 'GitHub: OAuth App client ID', text: 'The client ID of the OAuth App registered for Nostroma. Enable Device Flow in that app; the client secret is not used and is never stored. Each profile keeps its own sign-in.' },
      { name: 'Storage', text: 'Where models, chats and downloaded files live, how much room they take, and how to move them to another folder or drive. Change directory opens the Directory path field and Choose folder opens the system folder window to pick it. Moving copies first and switches over when the copy is complete. Under each name in the Downloaded models list is its exact model ID, as in Models.' },
      { name: 'AppContainer toolchain cache', text: 'In Windows, this part of Storage shows the Node and Python copies that sandboxed commands use, with their size and file count. Check cache reads the cache again. Clear cache asks for confirmation, then deletes the copies; running agent commands must finish first, and the next sandboxed command rebuilds the cache. Projects, chats and model files are not changed.' },
      { name: 'Engine', text: 'The installed engines, their backends and the engine update check. Installing for another graphics card, or reinstalling after a driver change, happens here.' },
      { name: 'Server', text: 'The OpenAI-compatible address and key other apps use, the tunnel that exposes it beyond this computer, and the requests served. The address is copied with one click; the key can be shown and replaced.' },
      { name: 'Phone', text: 'Pairs this computer with the Nostroma Android app. Start pairing to show a QR code and a 6-digit code; the phone can then use your loaded model, read and write your chats here, and see the engine, models, skills, tasks, workspaces and monitor from this computer. Connected phones appear in a list and can be revoked from the same panel. Keep pairing on while you use the phone.' },
      { name: 'App guide', text: 'Opens this manual: one row for each screen, button and option, with search, foldable sections and Expand all or Collapse all. It is also where Tour with Nono can be played again.' },
      { name: 'About', text: 'Shows the Nostroma lockup, the creator and creation date, the app version and the app update check. Check for updates asks GitHub for the latest published release, and a notice with a Download link appears when a new version is available. Privacy is separate and has three short blocks: what stays on this computer, what leaves only if you choose an API model or a tunnel, and what logs and tools keep. A line in the Privacy block notes that engine updates are in Settings > Engine.' },
    ],
  },
  {
    id: 'profiles', title: 'Profiles', intro: 'More than one person, or more than one way of working, on one install. You manage them in Settings → Profiles; the sidebar shows who is working now.', items: [
      { name: 'What a profile holds', text: 'Its own chats, workspaces, settings and models, in its own folder. One profile’s work is not visible from another, which is what makes it useful for a shared computer or for separating work from personal projects.' },
      { name: 'Switching', text: 'Choosing another profile takes effect the next time Nostroma starts: the app says so when you pick one, because the open windows still belong to the current profile.' },
      { name: 'Password', text: 'A profile can be protected with a password. The host asks for it before it shows anything, so the lock is not a screen the page could skip. Forgetting it means the profile cannot be opened; there is no recovery.' },
      { name: 'Delete', text: 'Removing a profile removes its folder with everything in it. The confirmation names the profile and what will go, and only profiles made here can be deleted; the default one cannot.' },
    ],
  },
];

export function AppGuideContent({ embedded = false }: { embedded?: boolean } = {}) {
  const [query, setQuery] = useState('');
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    const saved: Record<string, boolean> = {};
    for (const section of GUIDE) saved[section.id] = isFolded(section.id);
    return saved;
  });
  const q = query.trim().toLowerCase();
  const fold = (id: string, next: boolean) => {
    setFolded(current => ({ ...current, [id]: next }));
    rememberFolded(id, next);
  };
  const allFolded = GUIDE.every(section => folded[section.id]);
  /** The same per-section flags, written together: the next visit remembers the pair, not a separate global switch. */
  const foldAll = (next: boolean) => {
    const changes: Record<string, boolean> = {};
    for (const section of GUIDE) {
      changes[section.id] = next;
      rememberFolded(section.id, next);
    }
    setFolded(current => ({ ...current, ...changes }));
  };
  /** The index opens the section before scrolling, so a folded one is not just its title. */
  const goTo = (id: string) => {
    fold(id, false);
    requestAnimationFrame(() => document.getElementById(`guide-${id}`)?.scrollIntoView({ block: 'start' }));
  };
  /* The guide's long rows are not interface strings, so each translated guide
     carries its own copy. Search still keeps the English source and the words
     on screen. */
  const guide = GUIDE_TRANSLATIONS[currentLanguage()];
  const guideText = (source: string, translated?: string) => translated || tr(source);
  const matches = (section: GuideSection, item: GuideItem) => {
    if (!q) return true;
    const translated = guide?.[section.id]?.items[item.name];
    return `${item.name} ${item.text} ${item.catalogId ? trId(item.catalogId) : ''} ${translated?.name ?? ''} ${translated?.text ?? ''} ${tr(item.name)} ${tr(item.text)}`.toLowerCase().includes(q);
  };
  const sections = GUIDE
    .map(section => ({ ...section, items: section.items.filter(item => matches(section, item)) }))
    .filter(section => section.items.length);
  const count = sections.reduce((n, section) => n + section.items.length, 0);

  return <div className="appguide">
      <div className="appguide__head">
        {embedded ? null : <p className="small muted appguide__intro">{tr("What every screen, button and option does, and how to use it. The names here are the words the buttons carry.")}</p>}
        <input className="ns-input appguide__search" type="search" aria-label={tr("Search the guide")} placeholder={tr("Search the guide…")} value={query} onChange={e => setQuery(e.target.value)}/>
        {q
          ? <p className="xs muted" role="status">{tr(count === 1 ? '{0} entry matches.' : '{0} entries match.', [count])}</p>
            : <div className="appguide__indexrow">
                <nav className="appguide__index" aria-label={tr("Guide sections")}>{GUIDE.map(section =>
                  <button key={section.id} type="button" className="ns-btn ns-btn--ghost ns-btn--sm" onClick={() => goTo(section.id)}>{guideText(section.title, guide?.[section.id]?.title)}</button>)}</nav>
                <button type="button" className="ns-btn ns-btn--ghost ns-btn--sm appguide__toggle-all" onClick={() => foldAll(!allFolded)}>{tr(allFolded ? "Expand all" : "Collapse all")}</button>
              </div>}
      </div>
      <div className="appguide__body">
        {sections.map(section => <section className="appguide__section" id={`guide-${section.id}`} key={section.id}>
          {/* A search shows every match at once; otherwise each section folds on its own. */}
          <details className="ns-collapse appguide__fold" open={q ? true : !folded[section.id]}
            onToggle={event => { if (!q) fold(section.id, !event.currentTarget.open); }}>
            <summary className="appguide__summary" onClick={event => { if (q) event.preventDefault(); }}>
              <span className="h3">{guideText(section.title, guide?.[section.id]?.title)}</span>
              <Icon name="chevron" size={14} className="ns-chev" />
            </summary>
            <div className="ns-collapse__body">
              {section.intro ? <p className="small muted appguide__intro">{guideText(section.intro, guide?.[section.id]?.intro)}</p> : null}
              <div className="ns-card ns-card--flush appguide__items">
                {section.items.map(item => {
                  const translated = guide?.[section.id]?.items[item.name];
                  return <div className="appguide__item" key={item.name}>
                    <strong>{guideText(item.name, translated?.name)}</strong>
                    <span>{item.catalogId ? trId(item.catalogId) : guideText(item.text, translated?.text)}</span>
                  </div>;
                })}
              </div>
            </div>
          </details>
        </section>)}
        {count ? null : <p className="small muted">{tr("Nothing matches that search. Try a word from the button, such as “context”, “branch” or “shortcuts”.")}</p>}
      </div>
  </div>;
}
