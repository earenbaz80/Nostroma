/**
 * CONTRIBUTING.md checklist for a pull request title and body.
 *
 * The same rules apply to every pull request the agent opens: the title starts with its area in
 * square brackets, and the body carries the validation template with real content (problem and
 * result, approach, passed, failed, not run and limits). Example placeholders are refused.
 */
export const PR_TITLE_AREAS = Object.freeze(['Engine', 'GUI', 'TUI', 'Benchmark', 'Docs', 'Other']);
export const PR_BODY_LABELS = Object.freeze([
  'Problem and result:', 'Approach:', 'Validation:', 'Passed:', 'Failed:', 'Not run:', 'Limits:',
]);
export const PR_TEMPLATE = `Problem and result: <what happened before and what the change makes happen>
Related discussion: <issue URL and scope agreement, when required>
Approach: <why this fix and its compatibility effects>
Validation:
  Passed: <exact command, revision/environment, observed result>
  Failed: <exact command and failure, or none observed>
  Not run: <check, reason, and what remains unverified>
Limits: <known limitations or remaining work>`;

const TITLE_PATTERN = new RegExp(`^\\[(${PR_TITLE_AREAS.join('|')})\\] [A-Za-z0-9]`);
const PLACEHOLDER_PATTERN = /<[^<>\n]+>/;

/** Check one pull request title and body against the repository's CONTRIBUTING.md checklist. */
export function pullRequestChecklist(title, body) {
  const cleanTitle = String(title ?? '').replace(/\r\n/g, '\n').trim();
  const cleanBody = String(body ?? '').replace(/\r\n/g, '\n').trim();
  const problems = [];
  if (!cleanTitle) problems.push('Add a title that starts with its area in square brackets, such as "[Other] Fix the greeting".');
  else if (!TITLE_PATTERN.test(cleanTitle)) {
    problems.push(`Start the title with its area in square brackets (${PR_TITLE_AREAS.map(area => `[${area}]`).join(', ')}), then a short description.`);
  }
  if (!cleanBody) problems.push('Write the pull request body following CONTRIBUTING.md.');
  const lines = cleanBody.split('\n');
  for (const label of PR_BODY_LABELS) {
    const line = lines.find(entry => entry.trim().startsWith(label));
    if (!line) {
      problems.push(`Add the "${label}" line.`);
      continue;
    }
    if (label === 'Validation:') continue;
    const value = line.trim().slice(label.length).trim();
    if (value.length < 3) problems.push(`Write real content after "${label}".`);
    else if (/^<.*>$/.test(value)) problems.push(`Replace the example placeholder after "${label}".`);
  }
  if (PLACEHOLDER_PATTERN.test(`${cleanTitle}\n${cleanBody}`)) {
    problems.push('Remove example placeholders like "<...>" and write what you observed.');
  }
  return { ok: problems.length === 0, problems };
}

/** Plain sentence for a failed checklist, safe to show in a tool error. */
export function pullRequestChecklistMessage(problems) {
  return `The pull request text does not follow CONTRIBUTING.md: ${problems.join(' ')}`;
}
