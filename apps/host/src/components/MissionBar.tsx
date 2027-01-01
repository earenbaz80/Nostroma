import { tr } from '../lib/i18n';
import type { Goal } from '../lib/goal';
import type { Plan } from '../lib/plan';
import { missionActive, missionView } from '../lib/mission';
import { GoalBarView } from './GoalBar';
import { Icon } from './ui';
import { planCount } from './PlanCard';

export { missionActive };

/**
 * The mission at the top of the chat column, outside the scrolling messages:
 * while a goal or a plan is active, the goal and its state, the plan and its
 * progress, and the step being worked on stay in view. Pressing the plan row
 * opens the plan panel. When the goal is complete the bar stands down and the
 * goal bar returns above the message box.
 */
export function MissionBar({ chatId, goal, plan, onOpenPlan }: {
  chatId: string | null | undefined;
  goal: Goal | null;
  plan: Plan | null;
  onOpenPlan?: () => void;
}) {
  const view = missionView(goal, plan);
  if (!view) return null;
  const { activeGoal, activePlan, stepIndex, stepTotal, stepText } = view;
  return <div className="missionbar" data-goal={activeGoal?.phase} data-plan={activePlan?.state} role="region" aria-label={tr('Mission')}>
    <div className="missionbar__inner">
      {activeGoal ? <GoalBarView chatId={chatId} goal={activeGoal}/> : null}
      {activePlan ? <button type="button" className="missionbar__plan" onClick={onOpenPlan} title={activePlan.title} aria-label={tr('Plan')}>
        <Icon name="check" size={15}/>
        <span className="missionbar__plan-text"><strong>{tr('Plan')}</strong><span> · {activePlan.title}</span><span className="missionbar__count"> · {planCount(activePlan)}</span></span>
      </button> : null}
      {stepIndex > 0 && stepTotal >= stepIndex ? <p className="missionbar__step">{tr('Step {0} of {1}: {2}', [stepIndex, stepTotal, stepText])}</p> : null}
    </div>
  </div>;
}
