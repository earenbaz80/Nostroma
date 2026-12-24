/**
 * Short suggestions for the message box, written by the loaded model.
 * The local ideas live in the client (src/lib/nono-ideas.ts); this module only
 * builds the prompt, parses the answer and keeps the request shape in one place.
 */
export const IDEA_MODES = ['suggest', 'test'];

const LANGUAGES = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ru: 'Russian',
  zh: 'Chinese (Simplified)',
  ja: 'Japanese',
  ko: 'Korean',
};

/** What the route reads from the body: bounded text, a known mode and a language. */
export function ideaRequest(body = {}) {
  const draft = String(body.draft ?? '').trim().slice(0, 4000);
  const mode = IDEA_MODES.includes(body.mode) ? body.mode : 'suggest';
  const language = typeof body.language === 'string' && LANGUAGES[body.language] ? body.language : 'en';
  return { draft, mode, language };
}

/**
 * The prompt asks for exactly three short instructions the person can add to
 * the message they are already writing. "test" turns them into ways to be
 * quizzed or challenged; "suggest" keeps them about improving or continuing it.
 */
export function buildIdeasPrompt(draft, mode, language = 'en') {
  const languageName = LANGUAGES[language] ?? 'English';
  const task = mode === 'test'
    ? 'Each idea is a short instruction the person adds to their message so the assistant tests their understanding of the topic or draft, for example "Put me to the test with 3 questions", "Ask me about the weak points" or "Challenge my assumptions". Never write the quiz questions themselves.'
    : 'Each idea is a short instruction the person adds to their message to improve, clarify, continue or check the draft, for example "Improve the wording", "Give me a step-by-step plan" or "Look for errors and risks". Do not answer the draft.';
  return [
    'You are Nono, the small assistant beside a message box. The person is writing a message (the draft below).',
    'Return ONLY a valid JSON array of exactly 3 short strings, with no extra text. Each string must be at most 12 words, start with an action the person asks for, and be usable as a follow-up instruction in the same message.',
    task,
    `Write the ideas in ${languageName}. Do not use markdown, and do not number the items.`,
    'Draft:',
    '<draft>',
    draft,
    '</draft>',
  ].join('\n');
}

function cleanIdea(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
    .replace(/^[\s"'“”‘’\[\],;]+/, '')
    .replace(/[\s"'“”‘’\[\],;\\]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function readIdea(item) {
  if (typeof item === 'string') return cleanIdea(item);
  if (item && typeof item === 'object') {
    for (const key of ['idea', 'text', 'suggestion', 'prompt']) {
      if (typeof item[key] === 'string') return cleanIdea(item[key]);
    }
  }
  return '';
}

/** Reads the model's JSON array, with a plain list as a fallback. Keeps at most three unique ideas. */
export function parseIdeas(text) {
  const raw = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('['), end = raw.lastIndexOf(']');
  let items = [];
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(parsed)) items = parsed;
    } catch { /* fall through to the line reader */ }
  }
  if (!items.length) {
    const quoted = [...raw.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(match => match[1]);
    const trimmed = raw.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean);
    const listed = trimmed.filter(line => /^(?:[-*•]|\d+[.)]|["“])/.test(line));
    if (quoted.length >= 3) items = quoted;
    else if (listed.length >= 3) items = listed;
    else items = trimmed;
  }
  const ideas = [];
  for (const item of items) {
    const idea = readIdea(item);
    /* Loose extraction from a model's malformed JSON can land on a field name; never offer that as an idea. */
    if (/^(?:text|type|idea|ideas|suggestion|suggestions|prompt)$/i.test(idea)) continue;
    if (idea && !ideas.includes(idea)) ideas.push(idea);
    if (ideas.length === 3) break;
  }
  return ideas;
}
