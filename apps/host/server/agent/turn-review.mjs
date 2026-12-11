/**
 * The end-of-turn review: the instruction added to the agent prompt when the person turns it on, and the two
 * tools that only *suggest* a memory or a skill. The prompt and the tools are both available only while the
 * review is on; with it off the agent cannot suggest anything.
 *
 * A suggestion is not a write. The tools return text and keep nothing; the chat shows the suggestion as a card, and
 * the person presses Save there. That is why these tools are in the gate's read-only list even in Manual mode.
 */

export const PROPOSE_MEMORY = 'mcp__nostroma-agent__propose_memory';
export const PROPOSE_SKILL = 'mcp__nostroma-agent__propose_skill';

const TURN_REVIEW_MAX = Object.freeze({ text: 600, name: 80, description: 400, instructions: 20000 });

/**
 * Added after the agent prompt only when Settings -> Tools -> Review after each turn is on. It asks for the review
 * at the end and names the two tools that cannot save anything. The model may still choose that nothing is worth
 * keeping, which is the common answer.
 */
export const TURN_REVIEW_PROMPT = [
  `Before you finish a turn, review what you did. If you learned one lasting fact about the person or how they like to work, call ${PROPOSE_MEMORY} with one short sentence.`,
  `If you worked out a reusable procedure that would help a future chat, call ${PROPOSE_SKILL} with a short name, one line that says when it is useful, and numbered steps.`,
  'These two tools only show a suggestion to the person; they save nothing. Use each at most once in a turn, and only when it is worth keeping. If nothing is worth keeping, do not call them.',
  'At the end of a turn, never save a memory or a skill yourself: the person approves every suggestion in the card.',
].join(' ');

const oneLine = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The suggestion a propose tool asked for, or null when the call is not one or its fields are empty.
 * Pure: the MCP server uses it to validate, and the host projection uses the same answer to draw the card.
 */
export function proposalFor(name, raw) {
  const args = raw && typeof raw === 'object' ? raw : {};
  if (name === PROPOSE_MEMORY) {
    const text = oneLine(args.text, TURN_REVIEW_MAX.text);
    return text ? { kind: 'memory', text } : null;
  }
  if (name === PROPOSE_SKILL) {
    const title = oneLine(args.name, TURN_REVIEW_MAX.name);
    const description = oneLine(args.description, TURN_REVIEW_MAX.description);
    // Instructions keep their line breaks: they are steps, not a sentence.
    const instructions = String(args.instructions ?? '').trim().slice(0, TURN_REVIEW_MAX.instructions);
    return title && description && instructions ? { kind: 'skill', name: title, description, instructions } : null;
  }
  return null;
}

/** What the assistant is told after a suggestion, so it does not claim it saved anything. */
export function proposalReply(proposal) {
  return proposal.kind === 'memory'
    ? 'Suggested this note to the person. Nothing was saved; they decide in the chat.'
    : 'Suggested this skill to the person. Nothing was saved; they decide in the chat.';
}
