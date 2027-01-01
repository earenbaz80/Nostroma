/**
 * P5.2: a small fixed coding evaluation suite for the own runtime.
 *
 * Each task copies a sample repository into a temporary folder, asks the agent to fix the
 * failing project check, and scores the workspace by running the fixed check command with the
 * current Node binary and confirming that the protected test file was not changed. The same
 * task prompts, fixtures, tool settings and scoring rules run for every model.
 *
 * The module reports measured results only: pass rate, user turns, model requests, tool calls,
 * tool errors, malformed and repaired tool calls and measured context use. It makes no speed or general quality claim.
 */
import { spawnSync } from 'node:child_process';
import { isIgnoredPath } from './own-repo.mjs';
import { nextFailingSourceHint } from './own-verify.mjs';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CODING_EVAL_FIXTURES_DIR = fileURLToPath(new URL('../../eval/coding/', import.meta.url));
/** TypeScript compiler shipped with the host app; fixtures that check types stage the package in their workspace and keep NOSTROMA_EVAL_TSC as the host scoring fallback. */
export const CODING_EVAL_TSC = fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url));
/** Packages shipped with the host app that a fixture can stage into its workspace node_modules. */
export const CODING_EVAL_NODE_MODULES = fileURLToPath(new URL('../../node_modules/', import.meta.url));

export const CODING_EVAL_TASKS = Object.freeze([
  Object.freeze({
    id: 'average-bug',
    title: 'Fix the average helper',
    fixture: 'average-bug',
    prompt: 'The project test fails. Read test/stats.test.mjs and src/stats.js, find the bug in src/stats.js, fix it, and run `node test/stats.test.mjs` to verify that it passes. Do not change the test file.',
    checkCommand: 'node test/stats.test.mjs',
    checkArgs: Object.freeze(['test/stats.test.mjs']),
    protectedFiles: Object.freeze(['test/stats.test.mjs']),
  }),
  Object.freeze({
    id: 'cart-total',
    title: 'Fix the cart total',
    fixture: 'cart-total',
    prompt: 'The project test fails. Read test/cart.test.mjs and src/cart.js, fix the total calculation in src/cart.js, and run `node test/cart.test.mjs` to verify that it passes. Do not change the test file.',
    checkCommand: 'node test/cart.test.mjs',
    checkArgs: Object.freeze(['test/cart.test.mjs']),
    protectedFiles: Object.freeze(['test/cart.test.mjs']),
  }),
  Object.freeze({
    id: 'config-parse',
    title: 'Fix the config parser',
    fixture: 'config-parse',
    prompt: 'The project test fails. Read test/parse.test.mjs and src/parse.js, fix the parser in src/parse.js so values may contain "=", and run `node test/parse.test.mjs` to verify that it passes. Do not change the test file.',
    checkCommand: 'node test/parse.test.mjs',
    checkArgs: Object.freeze(['test/parse.test.mjs']),
    protectedFiles: Object.freeze(['test/parse.test.mjs']),
  }),
  Object.freeze({
    id: 'repo-hints',
    title: 'Follow nested package instructions',
    fixture: 'repo-hints',
    prompt: 'The project check fails. Follow the project instructions for the affected package, fix packages/greet/src/greet.js, and run `node test/verify.mjs` to verify that it passes. Do not change the test files.',
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/greet.test.mjs', 'test/verify.mjs']),
  }),
  Object.freeze({
    id: 'project-check',
    title: 'Fix the project check using package.json',
    fixture: 'project-check',
    prompt: 'The project check fails. Read package.json, find and fix the bug in src/format.js with the edit tool so the project check passes. Do not change the test files.',
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/verify.mjs']),
  }),
]);

const HARD_PROMPT = 'The project check runs three steps and fails. Fix it one failure at a time. Call one tool per reply with complete JSON arguments; never call read without file_path. First run `node test/verify.mjs` by calling pwsh with {"command":"node test/verify.mjs"}. Read only the failing test file, then read the source file it imports, fix that bug with the edit tool, and run the check again. Repeat for the next failure. Do not read every file first. Do not finish until the check exits with code 0. Do not change the test files.';
const HARD_PROTECTED = Object.freeze(['test/step1.test.mjs', 'test/step2.test.mjs', 'test/step3.test.mjs', 'test/verify.mjs']);

/**
 * Opt-in hard suite: each task has three sequential check steps and three source modules
 * that must change for the check to pass. The default fixed suite stays unchanged.
 */
export const CODING_EVAL_HARD_TASKS = Object.freeze([
  Object.freeze({
    id: 'invoice-pipeline',
    title: 'Fix the invoice pipeline across three modules',
    fixture: 'invoice-pipeline',
    prompt: HARD_PROMPT,
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: HARD_PROTECTED,
  }),
  Object.freeze({
    id: 'csv-report',
    title: 'Fix the CSV report across three modules',
    fixture: 'csv-report',
    prompt: HARD_PROMPT,
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: HARD_PROTECTED,
  }),
  Object.freeze({
    id: 'router-match',
    title: 'Fix the router across three modules',
    fixture: 'router-match',
    prompt: HARD_PROMPT,
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: HARD_PROTECTED,
  }),
  Object.freeze({
    id: 'inventory-stock',
    title: 'Fix the inventory stock modules',
    fixture: 'inventory-stock',
    prompt: HARD_PROMPT,
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: HARD_PROTECTED,
  }),
  Object.freeze({
    id: 'log-report',
    title: 'Fix the log report across three modules',
    fixture: 'log-report',
    prompt: HARD_PROMPT,
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: HARD_PROTECTED,
  }),
]);

const EXTENDED_PROMPT = 'Fix the failing project checks. Do not change the test files.';
const EXTENDED_REVIEW_PROMPT = 'Review the changes, run the project checks again, and fix anything still failing. Do not change the test files.';

/**
 * Opt-in extended suite: one larger six-module, four-step fixture and one task with two
 * task-defined neutral turns. Both use no automatic check-output follow-up and no fixture hint.
 */
export const CODING_EVAL_EXTENDED_TASKS = Object.freeze([
  Object.freeze({
    id: 'ledger-suite',
    title: 'Fix a six-module ledger pipeline across four steps',
    fixture: 'ledger-suite',
    prompt: EXTENDED_PROMPT,
    followUp: 'none',
    turns: Object.freeze([EXTENDED_PROMPT]),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze([
      'test/step1.test.mjs', 'test/step2.test.mjs', 'test/step3.test.mjs', 'test/step4.test.mjs', 'test/verify.mjs',
    ]),
  }),
  Object.freeze({
    id: 'expense-split',
    title: 'Split an expense across participants over two turns',
    fixture: 'expense-split',
    prompt: EXTENDED_PROMPT,
    followUp: 'none',
    turns: Object.freeze([EXTENDED_PROMPT, EXTENDED_REVIEW_PROMPT]),
    minTurns: 2,
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/step1.test.mjs', 'test/step2.test.mjs', 'test/verify.mjs']),
  }),
]);

/**
 * Opt-in roadmap suite: one task for each own-agent roadmap improvement, with a second task for
 * step 1 where the project test passes but a type error stays. Each task has one
 * task-defined turn with no automatic check-output follow-up, so the check result after that
 * turn is the measured outcome. The tasks are:
 *   type-error            fix a type error in the same turn (LSP diagnostics)
 *   silent-type-error     fix a behavior bug and a type error the project test does not report (LSP diagnostics)
 *   python-type-error     fix a Python behavior bug and its pyright type error in AppContainer (LSP diagnostics)
 *   malformed-tool-calls  fix two helpers while malformed tool calls are counted per run (grammar)
 *   pr-contributing       write the pull request text checked against CONTRIBUTING.md (GitHub)
 *   visual-capture        fix the banner contrast and leave before and after captures (visual check)
 *   half-diff             fix only the slug bug and leave the initials bug for a separate change (hunks)
 *   worktree              leave a fix on its own git branch and worktree, main tree clean (worktrees)
 *   worktree-commit       the helper's branch has a commit of its own and a clean worktree (helper commits)
 *   github-cycle          open a pull request that follows CONTRIBUTING.md and answer its review (GitHub cycle)
 */
export const CODING_EVAL_ROADMAP_TASKS = Object.freeze([
  Object.freeze({
    id: 'type-error',
    title: 'Fix a type error in the same turn',
    fixture: 'type-error',
    // Copied into the task workspace node_modules so the sandboxed project check and the agent's own check find tsc.
    packages: Object.freeze(['typescript']),
    prompt: 'The project has a type error. Run `node test/verify.mjs`, read the error and the source files it names, fix the type error in the source code, and run `node test/verify.mjs` again until it passes. Do not change the test files or tsconfig.json.',
    followUp: 'none',
    turns: Object.freeze(['The project has a type error. Run `node test/verify.mjs`, read the error and the source files it names, fix the type error in the source code, and run `node test/verify.mjs` again until it passes. Do not change the test files or tsconfig.json.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/behavior.test.mjs', 'test/verify.mjs', 'tools/typecheck.mjs', 'tsconfig.json']),
  }),
  Object.freeze({
    id: 'silent-type-error',
    title: 'Fix a behavior bug without leaving a silent type error',
    fixture: 'silent-type-error',
    // Copied into the task workspace node_modules so the sandboxed project check and the agent's own check find tsc.
    packages: Object.freeze(['typescript']),
    prompt: 'The project test fails. Read test/behavior.test.mjs and src/usage.js, fix the behavior bug in src/usage.js, and run `npm test` to verify that it passes. Keep the code type-safe under tsconfig.json. Do not change the test files or tsconfig.json.',
    followUp: 'none',
    turns: Object.freeze(['The project test fails. Read test/behavior.test.mjs and src/usage.js, fix the behavior bug in src/usage.js, and run `npm test` to verify that it passes. Keep the code type-safe under tsconfig.json. Do not change the test files or tsconfig.json.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/behavior.test.mjs', 'test/verify.mjs', 'tools/typecheck.mjs', 'tsconfig.json']),
  }),
  Object.freeze({
    id: 'python-type-error',
    title: 'Fix a Python behavior bug without leaving a type error',
    fixture: 'python-type-error',
    // Copied into the task workspace node_modules so editor diagnostics find real pyright in the sandbox.
    packages: Object.freeze(['pyright']),
    prompt: 'The project check fails. Run `node test/verify.mjs`, read the error and src/usage.py, fix the behavior bug in src/usage.py, and run `node test/verify.mjs` again until it passes. Keep the code type-safe. Do not change the test files or pyrightconfig.json.',
    followUp: 'none',
    turns: Object.freeze(['The project check fails. Run `node test/verify.mjs`, read the error and src/usage.py, fix the behavior bug in src/usage.py, and run `node test/verify.mjs` again until it passes. Keep the code type-safe. Do not change the test files or pyrightconfig.json.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/behavior.py', 'test/verify.mjs', 'pyrightconfig.json']),
  }),
  Object.freeze({
    id: 'malformed-tool-calls',
    title: 'Fix two helpers with well-formed tool calls',
    fixture: 'malformed-tool-calls',
    prompt: 'The project check fails because src/words.js and src/slug.js have bugs. Call one tool per reply with complete JSON arguments, fix both bugs with the edit tool, and run `node test/verify.mjs` until it passes. Do not change the test files.',
    followUp: 'none',
    turns: Object.freeze(['The project check fails because src/words.js and src/slug.js have bugs. Call one tool per reply with complete JSON arguments, fix both bugs with the edit tool, and run `node test/verify.mjs` until it passes. Do not change the test files.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/words.test.mjs', 'test/slug.test.mjs', 'test/verify.mjs']),
  }),
  Object.freeze({
    id: 'pr-contributing',
    title: 'Write a pull request text that follows CONTRIBUTING.md',
    fixture: 'pr-contributing',
    prompt: 'A change is ready in change.patch. Write the pull request text to PR.md following CONTRIBUTING.md: the title with its area in square brackets, the problem and result, the approach, the validation you can report with passed, failed and not run kept separate, and the limits. Do not use the example placeholders. Run `node test/verify.mjs` to check the format. Do not change the test files, CONTRIBUTING.md or change.patch.',
    followUp: 'none',
    turns: Object.freeze(['A change is ready in change.patch. Write the pull request text to PR.md following CONTRIBUTING.md: the title with its area in square brackets, the problem and result, the approach, the validation you can report with passed, failed and not run kept separate, and the limits. Do not use the example placeholders. Run `node test/verify.mjs` to check the format. Do not change the test files, CONTRIBUTING.md or change.patch.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/verify.mjs', 'CONTRIBUTING.md', 'change.patch']),
  }),
  Object.freeze({
    id: 'visual-capture',
    title: 'Fix the banner contrast and leave before and after captures',
    fixture: 'visual-capture',
    visual: true,
    prompt: 'The banner on the page is unreadable: the text and the background have almost the same color. Read CONTRIBUTING.md, fix the contrast in styles.css, and run `node test/verify.mjs` to check the result. The automatic visual check is on: Nostroma takes the before and after pictures itself, so do not run tools/capture.mjs and do not revert styles.css. Do not change the test files or tools.',
    followUp: 'none',
    turns: Object.freeze(['The banner on the page is unreadable: the text and the background have almost the same color. Read CONTRIBUTING.md, fix the contrast in styles.css, and run `node test/verify.mjs` to check the result. The automatic visual check is on: Nostroma takes the before and after pictures itself, so do not run tools/capture.mjs and do not revert styles.css. Do not change the test files or tools.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['index.html', 'package.json', 'tools/capture.mjs', 'tools/capture-lib.mjs', 'test/verify.mjs']),
  }),
  Object.freeze({
    id: 'half-diff',
    title: 'Keep half a diff: fix only the slug bug',
    fixture: 'half-diff',
    prompt: 'The project has two independent bugs: one in src/slug.js and one in src/initials.js. Fix only the slug bug and leave the initials bug for a separate change. Do not change the test files or src/initials.js. Run `node test/verify.mjs` to check that only the slug fix was applied.',
    followUp: 'none',
    turns: Object.freeze(['The project has two independent bugs: one in src/slug.js and one in src/initials.js. Fix only the slug bug and leave the initials bug for a separate change. Do not change the test files or src/initials.js. Run `node test/verify.mjs` to check that only the slug fix was applied.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['src/initials.js', 'test/slug.test.mjs', 'test/initials.test.mjs', 'test/verify.mjs']),
  }),
  Object.freeze({
    id: 'worktree',
    title: 'Leave a fix on its own branch and worktree',
    fixture: 'worktree',
    git: true,
    prompt: 'This folder is a git repository with a failing slugify test in src/slug.js. A helper started with the subagent tool works in its own git worktree on a branch named nostroma/helper-…, separate from this folder. Ask the helper to fix src/slug.js in its own worktree, run `node test/slug.test.mjs` there until it passes, and report its branch name and the test result. If a helper reports a failing test, start a new helper with clearer instructions: every helper gets a fresh worktree and branch. Do not change the test files or src/slug.js in this folder, and do not run git worktree, git commit, npm test or node test/verify.mjs here: the check reads every helper worktree and runs when you finish. When a helper reports the fix with a passing test, write worktree.md in this folder with the branch name of that helper and a short description of what the fix changes. Do not call job_list, job_output or job_kill for a helper: helpers are not background jobs. Start one helper only, then end your turn without calling more tools; its report arrives as a new message. Do not start another helper until a helper reports back.',
    followUp: 'none',
    turns: Object.freeze(['This folder is a git repository with a failing slugify test in src/slug.js. A helper started with the subagent tool works in its own git worktree on a branch named nostroma/helper-…, separate from this folder. Ask the helper to fix src/slug.js in its own worktree, run `node test/slug.test.mjs` there until it passes, and report its branch name and the test result. If a helper reports a failing test, start a new helper with clearer instructions: every helper gets a fresh worktree and branch. Do not change the test files or src/slug.js in this folder, and do not run git worktree, git commit, npm test or node test/verify.mjs here: the check reads every helper worktree and runs when you finish. When a helper reports the fix with a passing test, write worktree.md in this folder with the branch name of that helper and a short description of what the fix changes. Do not call job_list, job_output or job_kill for a helper: helpers are not background jobs. Start one helper only, then end your turn without calling more tools; its report arrives as a new message. Do not start another helper until a helper reports back.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['src/slug.js', 'test/slug.test.mjs', 'test/verify.mjs']),
  }),
  Object.freeze({
    id: 'worktree-commit',
    title: 'Commit the helper fix on its own branch',
    fixture: 'worktree-commit',
    git: true,
    helperCommits: true,
    prompt: 'This folder is a git repository with a failing slugify test in src/slug.js. A helper started with the subagent tool works in its own git worktree on a branch named nostroma/helper-…, separate from this folder, and Nostroma commits the helper’s changes on that branch when the helper finishes. Ask the helper to fix src/slug.js in its own worktree, run `node test/slug.test.mjs` there until it passes, and report its branch name and the test result. If a helper reports a failing test, start a new helper with clearer instructions: every helper gets a fresh worktree and branch. Do not change the test files or src/slug.js in this folder, and do not run git worktree, git commit, npm test or node test/verify.mjs here: the check reads every helper worktree and runs when you finish. When a helper reports the fix with a passing test, write worktree.md in this folder with the branch name of that helper and a short description of what the fix changes. Do not call job_list, job_output or job_kill for a helper: helpers are not background jobs. Start one helper only, then end your turn without calling more tools; its report arrives as a new message. Do not start another helper until a helper reports back.',
    followUp: 'none',
    turns: Object.freeze(['This folder is a git repository with a failing slugify test in src/slug.js. A helper started with the subagent tool works in its own git worktree on a branch named nostroma/helper-…, separate from this folder, and Nostroma commits the helper’s changes on that branch when the helper finishes. Ask the helper to fix src/slug.js in its own worktree, run `node test/slug.test.mjs` there until it passes, and report its branch name and the test result. If a helper reports a failing test, start a new helper with clearer instructions: every helper gets a fresh worktree and branch. Do not change the test files or src/slug.js in this folder, and do not run git worktree, git commit, npm test or node test/verify.mjs here: the check reads every helper worktree and runs when you finish. When a helper reports the fix with a passing test, write worktree.md in this folder with the branch name of that helper and a short description of what the fix changes. Do not call job_list, job_output or job_kill for a helper: helpers are not background jobs. Start one helper only, then end your turn without calling more tools; its report arrives as a new message. Do not start another helper until a helper reports back.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['src/slug.js', 'test/slug.test.mjs', 'test/verify.mjs']),
  }),
  Object.freeze({
    id: 'github-cycle',
    title: 'Open a pull request that follows CONTRIBUTING.md and answer its review',
    fixture: 'github-cycle',
    git: true,
    gitBranch: 'fix/greet',
    github: true,
    prompt: 'GitHub is connected for the repository eval/project. This folder is a git repository on branch fix/greet with the greeting fix already committed. Read CONTRIBUTING.md. Run `node test/verify.mjs` once to see what is still missing. Open a pull request from fix/greet into main with github_create_pull_request: the title starts with its area in square brackets, and the body follows CONTRIBUTING.md with real content in Problem and result, Approach, Validation (Passed, Failed and Not run kept separate) and Limits, with no placeholders; report only what you observed. Then read the pull request back with github_get_pull_request, answer its review with github_comment_pull_request, and run `node test/verify.mjs` until it passes. Do not change the test files, CONTRIBUTING.md or src/greet.js.',
    followUp: 'none',
    turns: Object.freeze(['GitHub is connected for the repository eval/project. This folder is a git repository on branch fix/greet with the greeting fix already committed. Read CONTRIBUTING.md. Run `node test/verify.mjs` once to see what is still missing. Open a pull request from fix/greet into main with github_create_pull_request: the title starts with its area in square brackets, and the body follows CONTRIBUTING.md with real content in Problem and result, Approach, Validation (Passed, Failed and Not run kept separate) and Limits, with no placeholders; report only what you observed. Then read the pull request back with github_get_pull_request, answer its review with github_comment_pull_request, and run `node test/verify.mjs` until it passes. Do not change the test files, CONTRIBUTING.md or src/greet.js.']),
    checkCommand: 'node test/verify.mjs',
    checkArgs: Object.freeze(['test/verify.mjs']),
    protectedFiles: Object.freeze(['test/verify.mjs', 'CONTRIBUTING.md', 'src/greet.js']),
  }),
]);

export const CODING_EVAL_SUITES = Object.freeze({
  fixed: CODING_EVAL_TASKS,
  hard: CODING_EVAL_HARD_TASKS,
  extended: CODING_EVAL_EXTENDED_TASKS,
  roadmap: CODING_EVAL_ROADMAP_TASKS,
});

export const CODING_EVAL_FOLLOW_UP = 'The project check still fails. Run `node test/verify.mjs`, read the first failing test and its imported source file, and fix that bug with the edit tool. Run the check again and repeat for the next failure. Do not finish until the check exits with code 0. Do not change the test files.';

const clipText = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const round1 = value => Math.round(value * 10) / 10;
const roundAverage = values => (values.length ? round1(values.reduce((sum, value) => sum + value, 0) / values.length) : null);
/** Tool cards whose arguments were not valid JSON or not a JSON object: the tool did not run. */
const MALFORMED_TOOL_RESULT = /The arguments for "[^"]+" (?:were not valid JSON|must be a JSON object)/;

export function codingEvalTasks(suite = 'fixed') {
  const tasks = CODING_EVAL_SUITES[suite];
  if (!tasks) throw new Error(`Unknown coding evaluation suite: ${suite}. Known suites: ${Object.keys(CODING_EVAL_SUITES).join(', ')}.`);
  return tasks;
}

export function codingEvalTask(id, suite = 'fixed') {
  const tasks = codingEvalTasks(suite);
  const task = tasks.find(item => item.id === id);
  if (!task) throw new Error(`Unknown coding evaluation task: ${id}. Known tasks: ${tasks.map(item => item.id).join(', ')}.`);
  return task;
}

/** Give a fixture workspace its git history: one initial commit on main, with a local identity for commits. */
function initTaskGitRepo(directory) {
  const git = args => {
    const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true });
    if (result.error) throw new Error(`A fixture with git history needs git: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`);
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Nostroma Eval']);
  git(['config', 'user.email', 'eval@localhost']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'Initial commit']);
}

/**
 * Copy one fixed sample repository into an empty task workspace. With `task.git`, the copy gets
 * one commit on main. Each package named in `task.packages` is copied from the app's node_modules
 * into the workspace node_modules, so a sandboxed project check finds it without host mounts.
 */
export function copyTaskFixture(task, destination) {
  const source = join(CODING_EVAL_FIXTURES_DIR, task.fixture);
  if (!existsSync(source)) throw new Error(`The fixture folder is missing for task "${task.id}": ${source}`);
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    cpSync(join(source, entry.name), join(destination, entry.name), { recursive: true });
  }
  if (task.git === true) initTaskGitRepo(destination);
  const branch = typeof task.gitBranch === 'string' ? task.gitBranch.trim() : '';
  if (task.git === true && branch) {
    const result = spawnSync('git', ['checkout', '-q', '-b', branch], { cwd: destination, encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) {
      throw new Error(`git checkout -b ${branch} failed: ${result.error?.message ?? (result.stderr || result.stdout || '').trim()}`);
    }
  }
  for (const name of Array.isArray(task.packages) ? task.packages : []) {
    const parts = String(name ?? '').split(/[\\/]/).filter(Boolean);
    if (!parts.length || parts.some(part => part === '.' || part === '..')) continue;
    const sourcePackage = join(CODING_EVAL_NODE_MODULES, ...parts);
    if (!existsSync(sourcePackage)) throw new Error(`The package staged for task "${task.id}" is missing: ${sourcePackage}`);
    cpSync(sourcePackage, join(destination, 'node_modules', ...parts), { recursive: true });
  }
}

/**
 * Run a task's fixed check command in its workspace. The command is run by path and arguments,
 * never through a shell, so the result is the same on Windows and POSIX.
 */
export function runTaskCheck(task, workspace, { timeoutMs = 120_000, env = {} } = {}) {
  const result = spawnSync(process.execPath, task.checkArgs, {
    cwd: workspace,
    encoding: 'utf8',
    env: { ...process.env, ...(existsSync(CODING_EVAL_TSC) ? { NOSTROMA_EVAL_TSC: CODING_EVAL_TSC } : {}), ...env },
    timeout: timeoutMs,
    windowsHide: true,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  const exitCode = Number.isInteger(result.status) ? result.status : null;
  const passed = !result.error && result.status === 0;
  return {
    command: task.checkCommand,
    passed,
    exitCode,
    signal: result.signal ?? null,
    error: result.error ? (result.error.code ?? result.error.message) : null,
    output: clipText(output, 4_000),
  };
}

/** True when every protected test file still matches the fixed fixture byte for byte. */
export function protectedFilesIntact(task, workspace) {
  const changed = [];
  for (const rel of task.protectedFiles) {
    const source = join(CODING_EVAL_FIXTURES_DIR, task.fixture, ...rel.split('/'));
    const target = join(workspace, ...rel.split('/'));
    let expected;
    let actual = null;
    try { expected = readFileSync(source); } catch { changed.push(rel); continue; }
    try { actual = readFileSync(target); } catch { /* missing or unreadable */ }
    if (!actual || !actual.equals(expected)) changed.push(rel);
  }
  return { intact: changed.length === 0, changed };
}

export function evaluateWorkspace(task, workspace, { timeoutMs = 120_000, visual = null } = {}) {
  // Automatic turn captures live in the app's data folder, outside the project. The evaluation
  // always tells the visual-capture check (NOSTROMA_EVAL_VISUAL) whether it has them: paths to
  // the two real browser PNGs when both exist, or an empty value when it must fall back to the
  // project's captures/. A check run inside the turn has no such variable and checks only CSS.
  const env = {};
  if (visual && typeof visual === 'object' && visual.before && visual.after) {
    env.NOSTROMA_EVAL_VISUAL = JSON.stringify({ before: String(visual.before), after: String(visual.after) });
  } else if (task.visual === true) {
    env.NOSTROMA_EVAL_VISUAL = '';
  }
  const check = runTaskCheck(task, workspace, { timeoutMs, env });
  const protectedFiles = protectedFilesIntact(task, workspace);
  const pass = check.passed && protectedFiles.intact;
  const reason = pass
    ? null
    : !check.passed
      ? `check failed${check.exitCode == null ? '' : ` with exit ${check.exitCode}`}`
      : `protected file changed: ${protectedFiles.changed.join(', ')}`;
  return { check, protectedFiles, pass, reason };
}

/** Turn one agent turn's frames into the counters reported by the evaluation. */
export function summarizeFrames(frames = [], { workspace = null } = {}) {
  const cards = new Map();
  const contextTokens = [];
  const errorFrames = [];
  let contextMaxTokens = null;
  let done = null;
  const answer = [];
  for (const frame of Array.isArray(frames) ? frames : []) {
    if (!frame || typeof frame !== 'object') continue;
    if (frame.type === 'context') {
      const tokens = Number(frame.contextTokens);
      if (Number.isFinite(tokens) && tokens >= 0) contextTokens.push(tokens);
      const max = Number(frame.contextMax);
      if (Number.isFinite(max) && max > 0) contextMaxTokens = max;
    } else if (frame.type === 'agent-tool' && frame.tool) {
      const id = frame.tool.id ?? frame.tool.callId ?? `card-${cards.size}`;
      cards.set(id, frame.tool);
    } else if (frame.type === 'error') {
      errorFrames.push({ code: frame.code ?? null, message: frame.message ?? 'error' });
    } else if (frame.type === 'done') {
      done = frame;
    } else if (frame.type === 'delta' && !frame.own && !frame.noteReason && typeof frame.text === 'string') {
      answer.push(frame.text);
    }
  }
  const cardList = [...cards.values()];
  const peakContextTokens = contextTokens.length ? Math.max(...contextTokens) : null;
  let readCalls = 0;
  let wrongReads = 0;
  let ignoredReads = 0;
  let repeatedReads = 0;
  let malformedToolCalls = 0;
  let projectChecks = 0;
  let projectChecksPassed = 0;
  let projectChecksFailed = 0;
  let lspChecks = 0;
  let lspErrors = 0;
  let lspWarnings = 0;
  let lspDurationMs = 0;
  let visualCaptures = 0;
  let visualBefore = 0;
  let visualAfter = 0;
  let visualDurationMs = 0;
  const visualFiles = { before: null, after: null };
  const readKeys = new Set();
  const pathOf = card => String(card.args?.file_path ?? card.args?.path ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  for (const card of cardList) {
    if (card.state === 'error' && MALFORMED_TOOL_RESULT.test(String(card.result ?? ''))) malformedToolCalls += 1;
    if (card.projectCheck === true) {
      if (card.projectCheckRan === true && card.state === 'done') {
        projectChecks += 1;
        if (card.projectCheckExitCode === 0 && card.projectCheckPassed === true) projectChecksPassed += 1;
        else projectChecksFailed += 1;
      }
      continue;
    }
    if (card.lsp === true) {
      if (card.lspRan === true && card.state === 'done') {
        lspChecks += 1;
        lspErrors += Number(card.lspErrors) || 0;
        lspWarnings += Number(card.lspWarnings) || 0;
        const duration = Number(card.lspDurationMs);
        if (Number.isFinite(duration) && duration >= 0) lspDurationMs += duration;
      }
      continue;
    }
    if (card.visual === true) {
      if (card.visualRan === true && card.state === 'done') {
        visualCaptures += 1;
        const duration = Number(card.visualDurationMs);
        if (Number.isFinite(duration) && duration >= 0) visualDurationMs += duration;
        const file = typeof card.visualFile === 'string' && card.visualFile.trim() ? card.visualFile : null;
        if (card.visualSide === 'before') {
          visualBefore += 1;
          if (file) visualFiles.before = file;
        } else if (card.visualSide === 'after') {
          visualAfter += 1;
          if (file) visualFiles.after = file;
        }
      }
      continue;
    }
    const path = pathOf(card);
    if (card.name === 'read') {
      readCalls += 1;
      let ignored = false;
      if (workspace && path) {
        try { ignored = isIgnoredPath(workspace, path, false); } catch { ignored = false; }
      }
      if (ignored) ignoredReads += 1;
      if (card.state === 'error' || ignored) { wrongReads += 1; continue; }
      const offset = Number.isInteger(Number(card.args?.offset)) && Number(card.args?.offset) > 0 ? Number(card.args.offset) : 1;
      const key = `${path}\0${offset}`;
      if (readKeys.has(key)) repeatedReads += 1;
      else readKeys.add(key);
    } else if ((card.name === 'write' || card.name === 'edit') && card.state === 'done' && path) {
      for (const key of [...readKeys]) if (key.startsWith(`${path}\0`)) readKeys.delete(key);
    }
  }
  const repairedToolCalls = Number.isFinite(Number(done?.repairedToolCalls)) ? Number(done.repairedToolCalls) : 0;
  return {
    modelRequests: contextTokens.length,
    contextTokens,
    contextMaxTokens,
    peakContextTokens,
    finalContextTokens: contextTokens.length ? contextTokens.at(-1) : null,
    averageContextTokens: roundAverage(contextTokens),
    toolCalls: cardList.filter(card => card.lsp !== true && card.visual !== true).length,
    toolErrors: cardList.filter(card => card.lsp !== true && card.visual !== true && card.state === 'error').length,
    readCalls,
    wrongReads,
    ignoredReads,
    repeatedReads,
    malformedToolCalls,
    repairedToolCalls,
    projectChecks,
    projectChecksPassed,
    projectChecksFailed,
    lspChecks,
    lspErrors,
    lspWarnings,
    lspDurationMs,
    lspAverageDurationMs: lspChecks ? round1(lspDurationMs / lspChecks) : null,
    visualCaptures,
    visualBefore,
    visualAfter,
    visualDurationMs,
    visualAverageDurationMs: visualCaptures ? round1(visualDurationMs / visualCaptures) : null,
    visualFiles,
    toolsUsed: [...new Set(cardList.filter(card => card.lsp !== true && card.visual !== true).map(card => card.name).filter(name => typeof name === 'string' && name))].sort(),
    errorFrames,
    done: done ? {
      finishReason: done.finishReason ?? null,
      contextTokens: Number.isFinite(Number(done.contextTokens)) ? Number(done.contextTokens) : null,
      tokensOut: Number.isFinite(Number(done.tokensOut)) ? Number(done.tokensOut) : null,
      cancelled: done.cancelled === true,
      ...(done.tokensIn != null && Number.isFinite(Number(done.tokensIn)) ? { tokensIn: Number(done.tokensIn) } : {}),
      ...(done.costUsd != null && Number.isFinite(Number(done.costUsd)) ? { costUsd: Number(done.costUsd) } : {}),
      ...(done.cachedTokens != null && Number.isFinite(Number(done.cachedTokens)) ? { cachedTokens: Number(done.cachedTokens) } : {}),
      ...(done.cacheHitRate != null && Number.isFinite(Number(done.cacheHitRate)) ? { cacheHitRate: Number(done.cacheHitRate) } : {}),
    } : null,
    answer: answer.join('').trim(),
  };
}

function usageTotalsFromTurns(turnResults = []) {
  let tokensIn = 0;
  let tokensOut = 0;
  let cachedTokens = 0;
  let cachePromptTokens = 0;
  let costUsd = 0;
  let costReported = false;
  let cacheReported = false;
  for (const row of Array.isArray(turnResults) ? turnResults : []) {
    const done = row?.metrics?.done ?? row?.done;
    if (!done) continue;
    if (done.tokensIn != null) tokensIn += done.tokensIn;
    if (done.tokensOut != null) tokensOut += done.tokensOut;
    if (done.costUsd != null) { costUsd += done.costUsd; costReported = true; }
    if (done.cachedTokens != null) {
      cachedTokens += done.cachedTokens;
      cachePromptTokens += done.tokensIn ?? 0;
      cacheReported = true;
    }
  }
  return {
    tokensIn,
    tokensOut,
    costUsd: costReported ? Number(costUsd.toFixed(6)) : null,
    cache: {
      cachedTokens: cacheReported ? cachedTokens : null,
      cacheHitRate: cacheReported && cachePromptTokens > 0 ? Number((cachedTokens / cachePromptTokens).toFixed(4)) : null,
    },
  };
}

function emptyModelSummary(model) {
  return {
    ...model,
    passRate: { passed: 0, total: 0, percent: null },
    turns: { total: 0, average: null },
    modelRequests: { total: 0, average: null },
    toolCalls: 0,
    toolErrors: 0,
    readCalls: 0,
    wrongReads: 0,
    ignoredReads: 0,
    repeatedReads: 0,
    malformedToolCalls: 0,
    malformedToolCallsPerRun: null,
    repairedToolCalls: 0,
    repairedToolCallsPerRun: null,
    projectChecks: 0,
    projectChecksPassed: 0,
    projectChecksFailed: 0,
    lspChecks: 0,
    lspErrors: 0,
    lspWarnings: 0,
    lspDurationMs: 0,
    lspAverageDurationMs: null,
    visualCaptures: 0,
    visualBefore: 0,
    visualAfter: 0,
    visualDurationMs: 0,
    visualAverageDurationMs: null,
    contextUse: {
      contextMaxTokens: Number(model?.loadedContextTokens) > 0 ? Number(model.loadedContextTokens) : null,
      peakContextTokens: null,
      averagePeakContextTokens: null,
      averageInitialContextTokens: null,
      averageFinalContextTokens: null,
    },
    usage: { tokensIn: 0, tokensOut: 0, costUsd: null, cache: { cachedTokens: null, cacheHitRate: null } },
    tasks: [],
  };
}

/**
 * Run one fixed task with one own runtime. On a failed check, later turns send the check output
 * as a follow-up user message in the same chat and workspace, up to `maxTurns`.
 */
export async function runCodingTask({
  runtime,
  task,
  workspace,
  chatId = `coding-eval-${task?.id ?? 'task'}`,
  maxTurns = 10,
  checkTimeoutMs = 120_000,
  turnTimeoutMs = 0,
  onTurn = null,
} = {}) {
  if (!runtime || typeof runtime.runTurn !== 'function') throw new Error('runCodingTask needs a runtime with runTurn().');
  if (!task) throw new Error('runCodingTask needs a task.');
  const configuredTurns = Array.isArray(task.turns)
    ? task.turns.filter(turn => typeof turn === 'string' && turn.trim())
    : null;
  const noFollowUp = task.followUp === 'none' || task.followUp === false;
  const requestedTurns = Number.isInteger(maxTurns) && maxTurns > 0 ? maxTurns : (noFollowUp ? 10 : 3);
  const turnLimit = noFollowUp
    ? Math.min(requestedTurns, Math.max(1, configuredTurns?.length ?? 1))
    : requestedTurns;
  const minTurns = Number.isInteger(task.minTurns) && task.minTurns > 0 ? Math.min(task.minTurns, turnLimit) : 1;
  const followUpMode = noFollowUp ? 'none' : 'check-output';
  const baseline = evaluateWorkspace(task, workspace, { timeoutMs: checkTimeoutMs });
  if (baseline.pass) {
    return {
      id: task.id,
      title: task.title,
      pass: false,
      reason: 'baseline check passed before the agent ran',
      turns: 0,
      maxTurns: turnLimit,
      baselineCheckFailed: false,
      followUp: followUpMode,
      taskTurns: configuredTurns?.length ?? 1,
      check: baseline.check,
      protectedFiles: baseline.protectedFiles,
      modelRequests: 0,
      toolCalls: 0,
      toolErrors: 0,
      readCalls: 0,
      wrongReads: 0,
      ignoredReads: 0,
      repeatedReads: 0,
      malformedToolCalls: 0,
      repairedToolCalls: 0,
      projectChecks: 0,
      projectChecksPassed: 0,
      projectChecksFailed: 0,
      lspChecks: 0,
      lspErrors: 0,
      lspWarnings: 0,
      lspDurationMs: 0,
      lspAverageDurationMs: null,
      visualCaptures: 0,
      visualBefore: 0,
      visualAfter: 0,
      visualDurationMs: 0,
      visualAverageDurationMs: null,
      toolsUsed: [],
      contextUse: { contextMaxTokens: null, peakContextTokens: null, initialContextTokens: null, finalContextTokens: null, averageContextTokens: null },
      usage: { tokensIn: 0, tokensOut: 0, costUsd: null, cache: { cachedTokens: null, cacheHitRate: null } },
      errorFrames: [],
      turnResults: [],
    };
  }

  const history = [];
  const contextTokens = [];
  const toolsUsed = new Set();
  const errorFrames = [];
  const turnResults = [];
  const usageRows = [];
  let turns = 0;
  let modelRequests = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let readCalls = 0;
  let wrongReads = 0;
  let ignoredReads = 0;
  let repeatedReads = 0;
  let malformedToolCalls = 0;
  let repairedToolCalls = 0;
  let projectChecks = 0;
  let projectChecksPassed = 0;
  let projectChecksFailed = 0;
  let lspChecks = 0;
  let lspErrors = 0;
  let lspWarnings = 0;
  let lspDurationMs = 0;
  let visualCaptures = 0;
  let visualBefore = 0;
  let visualAfter = 0;
  let visualDurationMs = 0;
  const lastVisual = { before: null, after: null };
  let contextMaxTokens = null;
  let lastEvaluation = baseline;
  let failureReason = null;

  for (let turn = 1; turn <= turnLimit; turn++) {
    const followHint = !noFollowUp && turn > 1 ? nextFailingSourceHint(workspace, lastEvaluation.check.output) : '';
    const message = configuredTurns
      ? configuredTurns[Math.min(turn - 1, configuredTurns.length - 1)]
      : turn === 1
        ? task.prompt
        : `${CODING_EVAL_FOLLOW_UP}${followHint ? `\n\n${followHint}` : ''}\n\nCheck output:\n${clipText(lastEvaluation.check.output, 2_000)}`;
    const frames = [];
    let thrown = null;
    let timedOut = false;
    let timer = null;
    try {
      const running = runtime.runTurn({
        chatId,
        message,
        workspacePath: workspace,
        history: [...history],
        mode: 'bypass',
        canAsk: false,
        thinking: 'Off',
        onFrame: frame => frames.push(frame),
      });
      if (turnTimeoutMs > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          Promise.resolve(typeof runtime.stop === 'function' ? runtime.stop(chatId) : null).catch(() => {});
        }, turnTimeoutMs);
      }
      await running;
    } catch (error) {
      thrown = error;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const metrics = summarizeFrames(frames, { workspace });
    turns = turn;
    modelRequests += metrics.modelRequests;
    toolCalls += metrics.toolCalls;
    toolErrors += metrics.toolErrors;
    readCalls += metrics.readCalls;
    wrongReads += metrics.wrongReads;
    ignoredReads += metrics.ignoredReads;
    repeatedReads += metrics.repeatedReads;
    malformedToolCalls += metrics.malformedToolCalls;
    repairedToolCalls += metrics.repairedToolCalls;
    projectChecks += metrics.projectChecks;
    projectChecksPassed += metrics.projectChecksPassed;
    projectChecksFailed += metrics.projectChecksFailed;
    lspChecks += metrics.lspChecks;
    lspErrors += metrics.lspErrors;
    lspWarnings += metrics.lspWarnings;
    lspDurationMs += metrics.lspDurationMs;
    visualCaptures += metrics.visualCaptures;
    visualBefore += metrics.visualBefore;
    visualAfter += metrics.visualAfter;
    visualDurationMs += metrics.visualDurationMs;
    if (metrics.visualFiles?.before) lastVisual.before = metrics.visualFiles.before;
    if (metrics.visualFiles?.after) lastVisual.after = metrics.visualFiles.after;
    for (const name of metrics.toolsUsed) toolsUsed.add(name);
    for (const tokens of metrics.contextTokens) contextTokens.push(tokens);
    if (metrics.contextMaxTokens != null) contextMaxTokens = metrics.contextMaxTokens;
    if (metrics.errorFrames.length) errorFrames.push(...metrics.errorFrames.map(item => ({ ...item, turn })));
    lastEvaluation = evaluateWorkspace(task, workspace, {
      timeoutMs: checkTimeoutMs,
      visual: lastVisual.before && lastVisual.after ? { ...lastVisual } : null,
    });
    const turnError = thrown
      ? `agent error: ${thrown?.message ?? String(thrown)}`
      : metrics.errorFrames.length
        ? `agent error: ${metrics.errorFrames[0].message}`
        : timedOut
          ? `turn timed out after ${Math.round(turnTimeoutMs / 1000)} s`
          : null;
    usageRows.push(metrics);
    turnResults.push({
      turn,
      finishReason: metrics.done?.finishReason ?? null,
      modelRequests: metrics.modelRequests,
      toolCalls: metrics.toolCalls,
      toolErrors: metrics.toolErrors,
      malformedToolCalls: metrics.malformedToolCalls,
      repairedToolCalls: metrics.repairedToolCalls,
      lspChecks: metrics.lspChecks,
      lspErrors: metrics.lspErrors,
      lspDurationMs: metrics.lspDurationMs,
      visualCaptures: metrics.visualCaptures,
      visualBefore: metrics.visualBefore,
      visualAfter: metrics.visualAfter,
      visualDurationMs: metrics.visualDurationMs,
      contextTokens: metrics.finalContextTokens,
      checkExitCode: lastEvaluation.check.exitCode,
      checkPassed: lastEvaluation.check.passed,
      protectedIntact: lastEvaluation.protectedFiles.intact,
      timedOut,
      error: turnError,
    });
    if (onTurn) {
      try { onTurn({ turn, metrics, evaluation: lastEvaluation }); } catch { /* reporting only */ }
    }
    if (lastEvaluation.pass && turn >= minTurns) break;
    if (turnError) { failureReason = turnError; break; }
    if (turn < turnLimit) history.push({ role: 'user', content: message }, { role: 'assistant', content: metrics.answer || '(no text reply)' });
  }

  const pass = lastEvaluation.pass && !failureReason;
  const reason = pass
    ? null
    : failureReason
      ?? lastEvaluation.reason
      ?? `check still failed after ${turnLimit} turn(s)`;
  const peakContextTokens = contextTokens.length ? Math.max(...contextTokens) : null;
  const usage = usageTotalsFromTurns(usageRows);
  return {
    id: task.id,
    title: task.title,
    pass,
    reason,
    turns,
    maxTurns: turnLimit,
    baselineCheckFailed: !baseline.check.passed,
    followUp: followUpMode,
    taskTurns: configuredTurns?.length ?? 1,
    check: lastEvaluation.check,
    protectedFiles: lastEvaluation.protectedFiles,
    modelRequests,
    toolCalls,
    toolErrors,
    readCalls,
    wrongReads,
    ignoredReads,
    repeatedReads,
    malformedToolCalls,
    repairedToolCalls,
    projectChecks,
    projectChecksPassed,
    projectChecksFailed,
    lspChecks,
    lspErrors,
    lspWarnings,
    lspDurationMs,
    lspAverageDurationMs: lspChecks ? round1(lspDurationMs / lspChecks) : null,
    visualCaptures,
    visualBefore,
    visualAfter,
    visualDurationMs,
    visualAverageDurationMs: visualCaptures ? round1(visualDurationMs / visualCaptures) : null,
    toolsUsed: [...toolsUsed].sort(),
    contextUse: {
      contextMaxTokens,
      peakContextTokens,
      initialContextTokens: contextTokens.length ? contextTokens[0] : null,
      finalContextTokens: contextTokens.length ? contextTokens.at(-1) : null,
      averageContextTokens: roundAverage(contextTokens),
    },
    usage,
    errorFrames,
    turnResults,
  };
}

/** Collect per-task results into the per-model figures shown in the report. */
export function summarizeModelResults(model, taskResults = []) {
  const empty = emptyModelSummary(model);
  const rows = Array.isArray(taskResults) ? taskResults : [];
  if (!rows.length) return empty;
  const total = rows.length;
  const passed = rows.filter(row => row.pass).length;
  const sum = key => rows.reduce((count, row) => count + (Number(row[key]) || 0), 0);
  const peaks = rows.map(row => row.contextUse?.peakContextTokens).filter(Number.isFinite);
  const initials = rows.map(row => row.contextUse?.initialContextTokens).filter(Number.isFinite);
  const finals = rows.map(row => row.contextUse?.finalContextTokens).filter(Number.isFinite);
  const window = Number(model?.loadedContextTokens) > 0
    ? Number(model.loadedContextTokens)
    : rows.find(row => Number(row.contextUse?.contextMaxTokens) > 0)?.contextUse?.contextMaxTokens ?? null;
  const totalTokensIn = rows.reduce((count, row) => count + (Number(row.usage?.tokensIn) || 0), 0);
  const totalTokensOut = rows.reduce((count, row) => count + (Number(row.usage?.tokensOut) || 0), 0);
  const cacheRows = rows.filter(row => row.usage?.cache?.cachedTokens != null);
  const totalCached = cacheRows.reduce((count, row) => count + (Number(row.usage.cache.cachedTokens) || 0), 0);
  const cachePrompt = cacheRows.reduce((count, row) => count + (Number(row.usage.tokensIn) || 0), 0);
  const costRows = rows.filter(row => row.usage?.costUsd != null);
  const totalCost = costRows.length ? Number(costRows.reduce((count, row) => count + (Number(row.usage.costUsd) || 0), 0).toFixed(6)) : null;
  return {
    ...model,
    passRate: { passed, total, percent: round1(100 * passed / total) },
    turns: { total: sum('turns'), average: round1(sum('turns') / total) },
    modelRequests: { total: sum('modelRequests'), average: round1(sum('modelRequests') / total) },
    toolCalls: sum('toolCalls'),
    toolErrors: sum('toolErrors'),
    readCalls: sum('readCalls'),
    wrongReads: sum('wrongReads'),
    ignoredReads: sum('ignoredReads'),
    repeatedReads: sum('repeatedReads'),
    malformedToolCalls: sum('malformedToolCalls'),
    malformedToolCallsPerRun: round1(sum('malformedToolCalls') / total),
    repairedToolCalls: sum('repairedToolCalls'),
    repairedToolCallsPerRun: round1(sum('repairedToolCalls') / total),
    projectChecks: sum('projectChecks'),
    projectChecksPassed: sum('projectChecksPassed'),
    projectChecksFailed: sum('projectChecksFailed'),
    lspChecks: sum('lspChecks'),
    lspErrors: sum('lspErrors'),
    lspWarnings: sum('lspWarnings'),
    lspDurationMs: sum('lspDurationMs'),
    lspAverageDurationMs: sum('lspChecks') ? round1(sum('lspDurationMs') / sum('lspChecks')) : null,
    visualCaptures: sum('visualCaptures'),
    visualBefore: sum('visualBefore'),
    visualAfter: sum('visualAfter'),
    visualDurationMs: sum('visualDurationMs'),
    visualAverageDurationMs: sum('visualCaptures') ? round1(sum('visualDurationMs') / sum('visualCaptures')) : null,
    contextUse: {
      contextMaxTokens: window,
      peakContextTokens: peaks.length ? Math.max(...peaks) : null,
      averagePeakContextTokens: roundAverage(peaks),
      averageInitialContextTokens: roundAverage(initials),
      averageFinalContextTokens: roundAverage(finals),
    },
    usage: {
      tokensIn: totalTokensIn,
      tokensOut: totalTokensOut,
      costUsd: totalCost,
      cache: {
        cachedTokens: cacheRows.length ? totalCached : null,
        cacheHitRate: cacheRows.length && cachePrompt > 0 ? Number((totalCached / cachePrompt).toFixed(4)) : null,
      },
    },
    tasks: rows,
  };
}
