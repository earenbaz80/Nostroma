/**
 * GitHub tools for Nostroma's own agent loop.
 *
 * These are the same actions the Harness gets from the agent MCP server, offered natively so the
 * own loop can finish the GitHub cycle: read issues and pull requests (with reviews and comments),
 * push a branch, open a pull request that follows CONTRIBUTING.md, and answer a review or comment.
 * They exist only while GitHub is connected. Reads stay look-only; pushes, new pull requests and
 * comments go through the approval gate like any other change.
 */
import { isAbsolute, relative, resolve } from 'node:path';
import { parseRepo } from '../github-repo.mjs';
import {
  githubCommentPullRequest, githubCreatePullRequest, githubIssue, githubIssues, githubPullRequest,
} from '../github-api.mjs';
import { pushProjectBranch } from '../github-project.mjs';
import { formatPullRequestText } from '../github-pr-text.mjs';

const fail = (code, message) => ({ ok: false, error: { code, message } });

function repoOf(value) {
  const repo = parseRepo(value);
  if (!repo) throw new Error('Write the repository as owner/name, or as a github.com address.');
  return repo;
}

const inside = (folder, root) => {
  const rel = relative(resolve(root), resolve(folder));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

function workspaceFor(list, wanted, context) {
  const workspaces = Array.isArray(list) ? list.filter(item => item && item.path) : [];
  const text = String(wanted ?? '').trim() || String(context?.workspace ?? '').trim();
  if (text) {
    const found = workspaces.find(item => inside(text, item.path));
    if (!found) throw new Error('That folder is not a project in this Nostroma profile.');
    return found;
  }
  if (workspaces.length === 1) return workspaces[0];
  throw new Error('Name the project folder to push.');
}

function accountFor(github) {
  try {
    const account = typeof github === 'function' ? github() : github;
    if (typeof account === 'string' && account) return { token: account };
    if (!account || typeof account !== 'object' || typeof account.token !== 'string' || !account.token) return null;
    return account;
  } catch { return null; }
}

function requestOptions(account) {
  const options = {};
  if (account.apiBase) options.apiBase = account.apiBase;
  if (typeof account.fetchImpl === 'function') options.fetchImpl = account.fetchImpl;
  return options;
}

/** Build the six GitHub tools. Every tool is offered only while a GitHub token is saved. */
export function createGithubTools({ github = () => null, workspaces = () => [], tools = () => undefined } = {}) {
  const connected = () => !!accountFor(github);
  const available = context => {
    if (!connected()) return false;
    const view = context?.tools ?? (typeof tools === 'function' ? tools() : tools);
    const off = view?.off;
    if (off instanceof Set) return !off.has('github');
    if (Array.isArray(off)) return !off.includes('github');
    return true;
  };
  const requireAccount = () => {
    const account = accountFor(github);
    if (!account) throw new Error('Connect GitHub in Settings first.');
    return account;
  };
  const workspaceList = () => {
    try { return typeof workspaces === 'function' ? workspaces() : workspaces; } catch { return []; }
  };

  const listIssues = {
    name: 'github_list_issues',
    description: 'List issues in a GitHub repository connected to this profile. It only reads. Pull requests are not included.',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'owner/name, or a github.com address.' },
        state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Which issues to list. Default open.' },
        limit: { type: 'number', description: 'How many to return, 1 to 100. Default 20.' },
      },
      required: ['repo'],
      additionalProperties: false,
    },
    available,
    execute: async args => {
      try {
        const account = requireAccount();
        const repo = repoOf(args.repo);
        const issues = await githubIssues(account.token, repo, { state: args.state, limit: args.limit }, requestOptions(account));
        const output = issues.length
          ? issues.map(item => `#${item.number} ${item.title} (${item.state}${item.labels.length ? ` · ${item.labels.join(', ')}` : ''})`).join('\n')
          : `No ${args.state === 'all' ? '' : `${args.state ?? 'open'} `}issues in ${repo.owner}/${repo.repo}.`;
        return { ok: true, output, repo: `${repo.owner}/${repo.repo}`, issues };
      } catch (error) { return fail('github_error', String(error?.message ?? error)); }
    },
  };

  const getIssue = {
    name: 'github_get_issue',
    description: 'Read one GitHub issue and its comments. Use it before changing code for a reported problem. It only reads.',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'owner/name, or a github.com address.' },
        number: { type: 'number', description: 'The issue number.' },
      },
      required: ['repo', 'number'],
      additionalProperties: false,
    },
    available,
    execute: async args => {
      try {
        const account = requireAccount();
        const repo = repoOf(args.repo);
        const item = await githubIssue(account.token, repo, args.number, requestOptions(account));
        const comments = item.commentsList.map(comment => `${comment.author}: ${comment.body}`).join('\n\n');
        const output = `#${item.number} ${item.title}\nState: ${item.state}\n\n${item.body}${comments ? `\n\nComments:\n${comments}` : ''}`;
        return { ok: true, output, repo: `${repo.owner}/${repo.repo}`, issue: item };
      } catch (error) { return fail('github_error', String(error?.message ?? error)); }
    },
  };

  const pushBranch = {
    name: 'github_push_branch',
    description: 'Push the current branch of a project to its GitHub origin. Use it after committing the changes and before opening a pull request. The saved GitHub token is used by the host, never shown to the model.',
    parameters: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'The project folder. Optional when this profile has one project.' },
        branch: { type: 'string', description: 'The branch to push. Optional when the folder is on that branch already.' },
      },
      additionalProperties: false,
    },
    available,
    execute: async (args, context) => {
      try {
        const account = requireAccount();
        const project = workspaceFor(workspaceList(), args.folder, context);
        const pushed = await pushProjectBranch({ cwd: project.path, token: account.token, branch: args.branch });
        return { ok: true, output: `Pushed ${pushed.branch} to ${pushed.remote}.`, ...pushed, folder: project.path };
      } catch (error) { return fail('github_error', String(error?.message ?? error)); }
    },
  };

  const getPullRequest = {
    name: 'github_get_pull_request',
    description: 'Read one GitHub pull request with its body, reviews, conversation comments and review comments. Use it after opening a pull request to check feedback and before answering it. It only reads.',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'owner/name, or a github.com address.' },
        number: { type: 'number', description: 'The pull request number.' },
      },
      required: ['repo', 'number'],
      additionalProperties: false,
    },
    available,
    execute: async args => {
      try {
        const account = requireAccount();
        const repo = repoOf(args.repo);
        const pull = await githubPullRequest(account.token, repo, args.number, requestOptions(account));
        return { ok: true, output: formatPullRequestText(pull), repo: `${repo.owner}/${repo.repo}`, pull };
      } catch (error) { return fail('github_error', String(error?.message ?? error)); }
    },
  };

  const createPullRequest = {
    name: 'github_create_pull_request',
    description: 'Open a GitHub pull request from a branch that is already pushed. The title starts with its area in square brackets ([Engine], [GUI], [TUI], [Benchmark], [Docs] or [Other]), then a short description. The body must follow CONTRIBUTING.md with these lines: "Problem and result:", "Approach:", "Validation:", "Passed:", "Failed:", "Not run:" and "Limits:", each with real content and no placeholders. It changes GitHub, so Manual mode asks first.',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'owner/name, or a github.com address.' },
        title: { type: 'string', description: 'The pull request title, starting with its area, such as "[Other] Fix the greeting".' },
        body: { type: 'string', description: 'The pull request body following CONTRIBUTING.md: "Problem and result:", "Approach:", "Validation:", "Passed:", "Failed:", "Not run:" and "Limits:" with real content.' },
        head: { type: 'string', description: 'The branch with the changes.' },
        base: { type: 'string', description: 'The branch to merge into. Default is the repository default.' },
      },
      required: ['repo', 'title', 'body', 'head'],
      additionalProperties: false,
    },
    available,
    execute: async args => {
      try {
        const account = requireAccount();
        const repo = repoOf(args.repo);
        const pull = await githubCreatePullRequest(account.token, repo, {
          title: args.title, body: args.body, head: args.head, base: args.base,
        }, requestOptions(account));
        return {
          ok: true,
          output: `Opened pull request #${pull.number}: ${pull.title}\n${pull.url}`,
          repo: `${repo.owner}/${repo.repo}`,
          pull,
        };
      } catch (error) { return fail('github_error', String(error?.message ?? error)); }
    },
  };

  const commentPullRequest = {
    name: 'github_comment_pull_request',
    description: 'Comment on a GitHub pull request, or reply to one review comment when reply_to is given. Use it to answer reviews and comments, and say what you changed or what still needs a decision. It changes GitHub, so Manual mode asks first.',
    parameters: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'owner/name, or a github.com address.' },
        number: { type: 'number', description: 'The pull request number.' },
        body: { type: 'string', description: 'The comment text.' },
        reply_to: { type: 'number', description: 'A review comment id to reply to in its thread. Leave it out for a general comment.' },
      },
      required: ['repo', 'number', 'body'],
      additionalProperties: false,
    },
    available,
    execute: async args => {
      try {
        const account = requireAccount();
        const repo = repoOf(args.repo);
        const comment = await githubCommentPullRequest(account.token, repo, {
          number: args.number, body: args.body, replyTo: args.reply_to,
        }, requestOptions(account));
        const output = comment.replyTo
          ? `Replied to review comment ${comment.replyTo} on pull request #${args.number}: ${comment.url || 'posted'}`
          : `Commented on pull request #${args.number}: ${comment.url || 'posted'}`;
        return { ok: true, output, repo: `${repo.owner}/${repo.repo}`, comment };
      } catch (error) { return fail('github_error', String(error?.message ?? error)); }
    },
  };

  return [listIssues, getIssue, pushBranch, getPullRequest, createPullRequest, commentPullRequest];
}
