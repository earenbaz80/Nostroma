/** The mission bar: goal and plan fixed above the scrolling chat while active. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const root = fileURLToPath(new URL('..', import.meta.url));
const built = await build({
  stdin: { contents: "export * from './src/lib/mission.ts';", resolveDir: root },
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
});
const M = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
const src = f => readFile(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8');

const goal = (phase, extra = {}) => ({ objective: 'Ship the fix', phase, round: 1, maxRounds: 3, ...extra });
const plan = (state, steps = [{ id: 'a', text: 'Read the code', state: 'done' }, { id: 'b', text: 'Fix it', state: 'running' }]) => ({ id: 'p1', title: 'Fix the bug', source: 'plan', state, steps });

test('a mission is active while a goal is not complete or a plan runs or is paused', () => {
  assert.equal(M.missionActive(goal('active'), null), true);
  assert.equal(M.missionActive(goal('paused'), null), true);
  assert.equal(M.missionActive(goal('blocked'), null), true);
  assert.equal(M.missionActive(goal('complete'), null), false);
  assert.equal(M.missionActive(null, plan('running')), true);
  assert.equal(M.missionActive(null, plan('paused')), true);
  assert.equal(M.missionActive(null, plan('done')), false);
  assert.equal(M.missionActive(null, plan('proposed')), false);
  assert.equal(M.missionActive(null, null), false);
});

test('the view carries the active goal, the running plan and the current step', () => {
  const view = M.missionView(goal('active', { step: { index: 2, total: 2, text: 'From the goal' } }), plan('running'));
  assert.equal(view.activeGoal.objective, 'Ship the fix');
  assert.equal(view.activePlan.title, 'Fix the bug');
  assert.equal(view.stepIndex, 2);
  assert.equal(view.stepTotal, 2);
  assert.equal(view.stepText, 'Fix it');
  assert.equal(M.missionView(goal('complete'), plan('done')), null);
  assert.equal(M.missionView(goal('complete'), plan('paused')).activeGoal, null);
  assert.equal(M.missionView(null, plan('running')).stepText, 'Fix it');
  const onlyGoal = M.missionView(goal('active', { step: { index: 1, total: 3, text: 'Goal step' } }), null);
  assert.equal(onlyGoal.activePlan, null);
  assert.equal(onlyGoal.stepText, 'Goal step');
});

test('the bar sits in the chat column before the scroller and the goal bar moves there while active', async () => {
  const chat = await src('screens/Chat.tsx');
  const bar = chat.indexOf('<MissionBar chatId={session?.id} goal={goal} plan={plan}');
  const col = chat.lastIndexOf('<DropZone className="chatcol">', bar);
  const scroller = chat.indexOf('<div className="main__body chat" ref={scroller}', bar);
  assert.ok(bar >= 0 && col >= 0 && bar > col && scroller > bar, 'MissionBar renders before the scrolling body');
  assert.match(chat, /missionActive\(goal, plan\)/);
  assert.match(chat, /\{missionOn \? null : <GoalBar chatId=\{session\?\.id\}\/>\}/);
  const barSrc = await src('components/MissionBar.tsx');
  assert.match(barSrc, /missionbar__plan/);
  assert.match(barSrc, /onClick=\{onOpenPlan\}/);
  assert.match(barSrc, /tr\('Step \{0\} of \{1\}: \{2\}'/);
  const guide = await src('components/AppGuide.tsx');
  assert.match(guide, /name: 'Mission bar at the top'/);
});
