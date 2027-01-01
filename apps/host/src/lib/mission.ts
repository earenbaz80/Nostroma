import type { Goal } from './goal';
import { currentStep, type Plan } from './plan';

/** True while a goal is still being worked on, or a plan is running or paused. */
export function missionActive(goal: Goal | null | undefined, plan: Plan | null | undefined): boolean {
  return !!goal && goal.phase !== 'complete' || !!plan && (plan.state === 'running' || plan.state === 'paused');
}

/**
 * What the mission bar shows above the scrolling chat: the active goal, the
 * plan that is running or paused, and the step being worked on (the plan's
 * step first, then the goal's own step).
 */
export function missionView(goal: Goal | null | undefined, plan: Plan | null | undefined) {
  const activeGoal = goal && goal.phase !== 'complete' ? goal : null;
  const activePlan = plan && (plan.state === 'running' || plan.state === 'paused') ? plan : null;
  if (!activeGoal && !activePlan) return null;
  const planStep = activePlan ? currentStep(activePlan) : 0;
  const stepIndex = planStep > 0 ? planStep : activeGoal?.step?.index ?? 0;
  const stepTotal = planStep > 0 ? activePlan!.steps.length : activeGoal?.step?.total ?? 0;
  const stepText = planStep > 0 ? activePlan!.steps[planStep - 1]?.text ?? '' : activeGoal?.step?.text ?? '';
  return { activeGoal, activePlan, stepIndex, stepTotal, stepText };
}
