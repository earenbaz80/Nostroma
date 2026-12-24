import { api } from './client';
import { tr } from './i18n';

/** The two kinds of ideas the message-box panel offers. */
export type IdeaMode = 'suggest' | 'test';

/**
 * Three ideas that cost nothing: no request and no model. With a draft they
 * are follow-up instructions the person can add to it; with an empty box they
 * are starting points. "test" turns them into ways to be put to the test.
 */
export function localIdeas(mode: IdeaMode, draft: string): string[] {
  const hasDraft = draft.trim().length > 0;
  if (mode === 'test') {
    return hasDraft
      ? [tr('Put me to the test on this'), tr('Ask me 3 questions to find gaps'), tr('Challenge my assumptions')]
      : [tr('Put me to the test with 3 questions'), tr('Ask me about a topic and correct me'), tr('Give me a short study quiz')];
  }
  if (!hasDraft) {
    return [tr('Help me sort out an idea'), tr('Give me a plan for this task'), tr('Review the project and suggest improvements')];
  }
  if (/\?\s*$/.test(draft.trim())) {
    return [tr('Answer step by step'), tr('Show an example'), tr('Look for errors and risks')];
  }
  return [tr('Improve the wording'), tr('Give me a step-by-step plan'), tr('Look for errors and risks')];
}

/** Asks the host for three short ideas about the draft, written by the loaded model. */
export async function modelIdeas(draft: string, mode: IdeaMode, language: string): Promise<string[]> {
  const result = await api.post<{ ideas?: unknown }>('/api/ideas', { draft, mode, language });
  const ideas = Array.isArray(result.ideas)
    ? result.ideas.filter((idea): idea is string => typeof idea === 'string' && idea.trim().length > 0).map(idea => idea.trim()).slice(0, 3)
    : [];
  if (ideas.length < 3) throw new Error('The model did not return three ideas.');
  return ideas;
}
