/**
 * Native plan runs and multi-round goals for one own agent turn.
 * The factory owns the active plan-run state and sends plan/goal frames through the turn's emit.
 */
import { goalEnding, goalRoundPrompt, GOAL_DEFAULT_ROUNDS } from './own-goals.mjs';
import { planView, stepLine } from './plan.mjs';
import { syntheticUser } from './own-loop-support.mjs';

export function createTurnGoals({
  chatId, toolContext, planStore, goals, emit, onPlan, onGoal,
  announceGoal, clearGoalStatus, turn, getMessages,
}) {
  let planRunState = null;

  const planStepFrame = (plan, index) => {
    const st = plan.steps[index];
    return {
      type: 'plan-step', planId: plan.id, stepId: st.id, index: index + 1, total: plan.steps.length,
      state: st.state, text: st.text, summary: st.summary ?? null,
      line: stepLine(index, plan.steps.length, st.text, st.state === 'running' ? 'started' : st.state),
    };
  };

  const emitPlan = (event, plan, extra = {}) => {
    const view = planView(plan);
    emit({ type: 'plan', event, plan: view, ...extra });
    try { onPlan(chatId, event, view); } catch { /* page gone */ }
    return view;
  };

  toolContext.plans = planStore;
  toolContext.emitPlanFrame = (event, plan) => { emitPlan(event, plan); };
  toolContext.emitPlanStep = (plan, index) => { emit(planStepFrame(plan, index)); };

  const startNextGoalRound = () => {
    const current = goals.startRound(chatId);
    if (!current) return false;
    const view = goals.view(chatId);
    emit({ type: 'goal', goal: view });
    try { onGoal(chatId, view); } catch { /* page gone */ }
    const max = Number.isInteger(current.maxGoalRounds) && current.maxGoalRounds > 0 ? current.maxGoalRounds : null;
    emit({
      type: 'status', seq: ++turn.statusSeq, phase: 'goal', code: 'goal-step', text: 'Working on the goal…',
      args: { round: current.roundsStarted, ...(max ? { max } : {}) }, elapsedMs: 0,
    });
    turn.goalStatusShown = true;
    getMessages().push(syntheticUser(goalRoundPrompt(current.objective, current.roundsStarted, max)));
    return true;
  };

  const initPlanRun = planRun => {
    if (!planRun?.planId) return;
    const plan = planStore.get(chatId);
    if (!plan || plan.id !== planRun.planId) return;
    planStore.update(chatId, p => { p.state = 'running'; p.goalStarted = true; });
    let current = planStore.get(chatId);
    const at = current.steps.findIndex(step => step.state !== 'done' && step.state !== 'skipped');
    if (at < 0) {
      planStore.update(chatId, p => { p.state = 'done'; });
      emitPlan('done', planStore.get(chatId));
    } else {
      planStore.update(chatId, p => { p.steps[at].state = 'running'; });
      current = planStore.get(chatId);
      planRunState = { planId: current.id, once: planRun.once === true, index: at };
      emit(planStepFrame(current, at));
      emitPlan('step', current);
    }
  };

  const handleRoundFinished = ({ streamed, createdGoalThisTurn, flushHeldText }) => {
    if (!(turn.goalRun || createdGoalThisTurn)) return { action: 'none' };
    flushHeldText();
    const messages = getMessages();
    const current = goals.get(chatId);
    if (planRunState) {
      const plan = planStore.get(chatId);
      if (plan && plan.id === planRunState.planId) {
        const stepIndex = planRunState.index;
        const answeredNow = typeof streamed?.content === 'string' ? streamed.content : '';
        const active = current?.phase === 'active' && current.activation === 'armed';
        const complete = current?.phase === 'complete';
        if (active || complete) {
          const summary = answeredNow.replace(/\s+/g, ' ').trim().slice(0, 140) || 'Done.';
          planStore.update(chatId, p => { p.steps[stepIndex].state = 'done'; p.steps[stepIndex].summary = summary; });
          let updated = planStore.get(chatId);
          emit(planStepFrame(updated, stepIndex));
          const next = updated.steps.findIndex((step, i) => i > stepIndex && step.state !== 'done' && step.state !== 'skipped');
          if (complete || next < 0 || planRunState.once || !active) {
            planStore.update(chatId, p => { p.state = complete || next < 0 ? 'done' : 'approved'; });
            updated = planStore.get(chatId);
            emitPlan(updated.state === 'done' ? 'done' : 'step', updated);
            if (!complete && active) {
              try { goals.pause(chatId); announceGoal(); } catch { /* goal already gone */ }
              clearGoalStatus();
            }
            planRunState = null;
            if (!complete) return { action: 'break', finalReason: 'stop' };
          } else {
            planRunState.index = next;
            planStore.update(chatId, p => { p.steps[next].state = 'running'; });
            updated = planStore.get(chatId);
            emit(planStepFrame(updated, next));
            emitPlan('step', updated);
          }
        } else {
          planStore.update(chatId, p => {
            if (p.steps[stepIndex]?.state === 'running') p.steps[stepIndex].state = 'pending';
            if (p.state === 'running') p.state = 'paused';
          });
          emit(planStepFrame(planStore.get(chatId), stepIndex));
          emitPlan('paused', planStore.get(chatId));
          planRunState = null;
        }
      } else {
        planRunState = null;
      }
    }
    if (current && current.phase === 'active' && current.activation === 'armed') {
      if (!turn.goalRun) turn.goalRun = true;
      const limit = Number.isInteger(current.maxGoalRounds) && current.maxGoalRounds > 0 ? current.maxGoalRounds : GOAL_DEFAULT_ROUNDS;
      if ((current.roundsStarted ?? 0) >= limit) {
        goals.block(chatId, { code: 'round-limit' });
        const view = goals.view(chatId);
        emit({ type: 'goal', goal: view });
        try { onGoal(chatId, view); } catch { /* page gone */ }
        const ending = goalEnding(view);
        if (ending) emit({ type: 'delta', text: ending });
        clearGoalStatus();
        return { action: 'break', finalReason: 'stop' };
      }
      const answered = typeof streamed?.content === 'string' ? streamed.content : '';
      if (answered) messages.push({ role: 'assistant', content: answered });
      if (!startNextGoalRound()) {
        clearGoalStatus();
        return { action: 'break', finalReason: 'stop' };
      }
      return { action: 'continue' };
    }
    if (current && ['complete', 'blocked', 'paused'].includes(current.phase)) {
      const view = goals.view(chatId);
      emit({ type: 'goal', goal: view });
      try { onGoal(chatId, view); } catch { /* page gone */ }
      const ending = goalEnding(view);
      if (ending) emit({ type: 'delta', text: ending });
      clearGoalStatus();
      return { action: 'break', finalReason: 'stop' };
    }
    if (turn.goalRun) {
      clearGoalStatus();
      return { action: 'break', finalReason: 'stop' };
    }
    return { action: 'none' };
  };

  const endPlanRun = () => {
    if (!planRunState) return;
    try {
      const plan = planStore.get(chatId);
      if (plan && plan.id === planRunState.planId) {
        planStore.update(chatId, p => {
          const step = p.steps[planRunState.index];
          if (step?.state === 'running') step.state = 'pending';
          if (p.state === 'running') p.state = 'approved';
        });
        emitPlan('step', planStore.get(chatId));
      }
    } catch { /* plan state never blocks the end of a turn */ }
    planRunState = null;
  };

  return { emitPlan, startNextGoalRound, initPlanRun, handleRoundFinished, endPlanRun };
}
