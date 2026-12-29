// Report step of .github/workflows/gguf-catalog.yml (actions/github-script@v7).
//
// VERIFY_EXIT is the exit code of `packaging/gguf_catalog_tool.py verify`:
//   '0'  every entry matches Hugging Face -> comment on and close each open catalog issue;
//   '1'  an entry differs -> open the issue, or comment on the open one, with the output;
//   anything else (2: Hugging Face did not answer; another code: the checker stopped) -> leave the issue alone.
// The output of verify is read from $RUNNER_TEMP/gguf-catalog-verify.txt.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TITLE = '[Other] Curated GGUF catalog differs from Hugging Face';

module.exports = async ({ github, context, core, env = process.env }) => {
  const exit = String(env.VERIFY_EXIT ?? '').trim();
  const report = path.join(env.RUNNER_TEMP || '', 'gguf-catalog-verify.txt');
  const output = fs.existsSync(report) ? fs.readFileSync(report, 'utf8').trim() : '';
  const run = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
  const openIssues = async () => (await github.rest.issues.listForRepo({ ...context.repo, state: 'open', per_page: 100 }))
    .data.filter(issue => !issue.pull_request && issue.title === TITLE);

  if (exit === '0') {
    for (const issue of await openIssues()) {
      await github.rest.issues.createComment({
        ...context.repo,
        issue_number: issue.number,
        body: `Every curated entry matches Hugging Face again (${run}). Closing this issue.`,
      });
      await github.rest.issues.update({ ...context.repo, issue_number: issue.number, state: 'closed' });
    }
    return;
  }

  if (exit !== '1') {
    // Hugging Face did not answer (exit 2) or the checker stopped: this run found no difference, so no issue is opened or changed.
    core?.notice?.(`The catalog check ended with code ${exit || 'unknown'}, which is not a difference; no issue was opened or changed. See ${run}.`);
    return;
  }

  const issues = await openIssues();
  const body = [
    `\`python packaging/gguf_catalog_tool.py verify\` found a difference with Hugging Face (${run}).`,
    '',
    '```',
    output.slice(-60000) || 'The verify step printed nothing.',
    '```',
    '',
    'Nothing was changed by the check itself. To refresh an entry, run `python packaging/gguf_catalog_tool.py refresh` (it reads the repository main branch again) or `python packaging/gguf_catalog_tool.py add REPO --group GROUP`, then run `verify` again. This workflow opens a pull request with the refreshed catalog when it can update every changed entry.',
    '',
    'This issue closes by itself when a later scheduled run finds every entry matching.',
  ].join('\n');
  if (issues.length) {
    await github.rest.issues.createComment({ ...context.repo, issue_number: issues[0].number, body });
  } else {
    await github.rest.issues.create({ ...context.repo, title: TITLE, body });
  }
};
