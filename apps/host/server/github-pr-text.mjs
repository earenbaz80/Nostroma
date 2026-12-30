/**
 * Plain-text view of a pull request, its reviews and its comments for the agent tools.
 * Everything stays readable in one tool result: the pull request, every review, conversation
 * comments and inline review comments with the ids needed to answer them.
 */
const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export function formatPullRequestText(pull) {
  const reviews = Array.isArray(pull?.reviews) ? pull.reviews : [];
  const comments = Array.isArray(pull?.comments) ? pull.comments : [];
  const reviewComments = Array.isArray(pull?.reviewComments) ? pull.reviewComments : [];
  const lines = [
    `Pull request #${pull?.number ?? ''}: ${pull?.title ?? ''}`,
    `State: ${pull?.state ?? ''}${pull?.draft ? ' (draft)' : ''}${pull?.merged ? ' (merged)' : ''}${pull?.author ? ` · author: ${pull.author}` : ''}`,
    `Branch: ${pull?.head ?? ''} -> ${pull?.base ?? ''}${pull?.url ? ` · ${pull.url}` : ''}`,
    '',
    'Body:',
    String(pull?.body ?? '').trim() || '(no body)',
    '',
    `Reviews (${reviews.length}):`,
  ];
  if (!reviews.length) lines.push('(none)');
  for (const review of reviews) {
    lines.push(`- Review ${review.id} by ${review.author || 'someone'} (${review.state || 'COMMENTED'}${review.submittedAt ? `, ${review.submittedAt}` : ''}): ${clip(review.body, 3000) || '(no text)'}`);
  }
  lines.push('', `Comments (${comments.length}):`);
  if (!comments.length) lines.push('(none)');
  for (const comment of comments) {
    lines.push(`- Comment ${comment.id} by ${comment.author || 'someone'}${comment.createdAt ? `, ${comment.createdAt}` : ''}: ${clip(comment.body, 3000)}`);
  }
  lines.push('', `Review comments (${reviewComments.length}):`);
  if (!reviewComments.length) lines.push('(none)');
  for (const comment of reviewComments) {
    const where = comment.path ? `${comment.path}${comment.line ? `:${comment.line}` : ''}` : 'the pull request';
    lines.push(`- Comment ${comment.id} by ${comment.author || 'someone'} on ${where}: ${clip(comment.body, 3000)}`);
  }
  return lines.join('\n');
}
