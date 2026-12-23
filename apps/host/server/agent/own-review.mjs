/**
 * Turn-review suggestions for Nostroma's own agent loop.
 *
 * These two tools follow the Harness contract in turn-review.mjs: they only suggest a memory or a skill, return
 * the reply from the shared module and write nothing. Both are offered and accepted only while Settings -> Tools
 * -> Review after each turn is on. The person saves a suggestion from the proposal card in the chat.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PROPOSE_MEMORY, PROPOSE_SKILL, TURN_REVIEW_PROMPT, proposalFor, proposalReply } from './turn-review.mjs';
import { readMemory } from '../memory.mjs';
import { skillSlug } from '../skill-files.mjs';

const fail = (code, message) => ({ ok: false, error: { code, message } });

const PROPOSE_MEMORY_DESCRIPTION = 'Suggest one short, lasting fact about the person for the chat card. This saves nothing: the person presses Save there. Use it only in an end-of-turn review, not when the person asked you to remember something (use remember for that).';
const PROPOSE_SKILL_DESCRIPTION = 'Suggest a reusable skill for the chat card. This saves nothing: the person presses Save there. Use it only in an end-of-turn review, not when the person asked you to learn or save a procedure.';

/** Build the propose_memory and propose_skill definitions, available only with reviewTurn on. */
export function createReviewTools({ memoryFile = null, createdSkillsDir = null, tools = () => undefined } = {}) {
  const viewOf = context => {
    try {
      const view = context?.tools ?? (typeof tools === 'function' ? tools() : tools);
      return view && typeof view === 'object' ? view : null;
    } catch { return null; }
  };
  const reviewOn = context => viewOf(context)?.reviewTurn === true;

  const proposeMemory = {
    name: PROPOSE_MEMORY,
    description: PROPOSE_MEMORY_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: 'One sentence, at most 600 characters.' } },
      required: ['text'],
      additionalProperties: false,
    },
    available: context => reviewOn(context),
    execute: async args => {
      const proposal = proposalFor(PROPOSE_MEMORY, args);
      if (!proposal) return fail('invalid_arguments', 'Write one short note, at most 600 characters.');
      if (memoryFile && readMemory(memoryFile).entries.some(entry => entry.text.toLowerCase() === proposal.text.toLowerCase())) {
        return { ok: true, output: 'That note is already remembered, so there is nothing to suggest.' };
      }
      return { ok: true, output: proposalReply(proposal) };
    },
  };

  const proposeSkill = {
    name: PROPOSE_SKILL,
    description: PROPOSE_SKILL_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'A short name, at most 80 characters.' },
        description: { type: 'string', description: 'One line that says when the skill is useful.' },
        instructions: { type: 'string', description: 'The steps, at most 20,000 characters.' },
      },
      required: ['name', 'description', 'instructions'],
      additionalProperties: false,
    },
    available: context => reviewOn(context),
    execute: async args => {
      const proposal = proposalFor(PROPOSE_SKILL, args);
      if (!proposal) return fail('invalid_arguments', 'Give the skill a name, say when it is useful, and write its steps.');
      const id = skillSlug(proposal.name);
      if (!id) return fail('invalid_arguments', 'Give the skill a name with letters.');
      if (createdSkillsDir && existsSync(join(createdSkillsDir, id))) {
        return { ok: true, output: 'A skill with that name is already saved, so there is nothing to suggest.' };
      }
      return { ok: true, output: proposalReply(proposal) };
    },
  };

  return [proposeMemory, proposeSkill];
}

export { TURN_REVIEW_PROMPT };
