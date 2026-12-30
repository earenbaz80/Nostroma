#!/usr/bin/env node
/**
 * The app's own tools for the agent: memory, chat recall and learning a skill.
 *
 * The Harness starts this file as a stdio MCP server (the same transport as the person's own tools). The host writes a
 * small JSON file with the folders this server may touch:
 *
 *   { memoryFile, chatsDir, createdSkillsDir, liveSkillsDir, reviewTurn }
 *
 * The tools are deliberately plain:
 *   remember       add one lasting note (bounded, editable in Skills)
 *   forget         remove one note by id or by words
 *   search_chats   read the saved chats and return short snippets
 *   save_skill     write a SKILL.md the person can review in Skills
 *   propose_memory and propose_skill are listed and accepted only when reviewTurn is true
 *
 * Nothing here talks to a model. A write is one file operation; the approval gate asks the person in Manual mode
 * before it runs. Errors are returned as text, never printed to stdout (stdout is the JSON-RPC channel).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { addMemory, memoryList, readMemory, removeMemory } from '../memory.mjs';
import { chatSearchData, chatSearchText, searchChats } from '../chat-search.mjs';
import { skillFileText, skillSlug, writeCreatedSkill } from '../skill-files.mjs';
import { parseRepo } from '../github-repo.mjs';
import { githubCommentPullRequest, githubCreatePullRequest, githubIssue, githubIssues, githubPullRequest } from '../github-api.mjs';
import { pushProjectBranch } from '../github-project.mjs';
import { formatPullRequestText } from '../github-pr-text.mjs';
import { PROPOSE_MEMORY, PROPOSE_SKILL, proposalFor, proposalReply } from './turn-review.mjs';

const [configFile] = process.argv.slice(2);
if (!configFile) { console.error('usage: nostroma-agent-mcp.mjs <config.json>'); process.exit(2); }

function config() {
  try {
    const parsed = JSON.parse(readFileSync(configFile, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const PROPOSE_MEMORY_TOOL = 'propose_memory';
const PROPOSE_SKILL_TOOL = 'propose_skill';
const PROPOSE_TOOLS = new Set([PROPOSE_MEMORY_TOOL, PROPOSE_SKILL_TOOL]);

const githubRepo = value => {
  const repo = parseRepo(value);
  if (!repo) throw new Error('Write the repository as owner/name, or as a github.com address.');
  return repo;
};

const inside = (folder, root) => {
  const rel = relative(resolve(root), resolve(folder));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** The folder a push may use: named by the person, or the only project when there is one. */
function workspaceFor(cfg, wanted) {
  const list = Array.isArray(cfg.githubWorkspaces) ? cfg.githubWorkspaces.filter(w => w && w.path) : [];
  const text = String(wanted ?? '').trim();
  if (text) {
    const found = list.find(w => inside(text, w.path));
    if (!found) throw new Error('That folder is not a project in this Nostroma profile.');
    return found;
  }
  if (list.length === 1) return list[0];
  throw new Error('Name the project folder to push.');
}

function toolList() {
  const tools = [
    {
      name: 'remember',
      description: 'Save one short, lasting fact about the person or how they like to work. Use it only when the person asks you to remember something, or when a preference is clearly worth keeping for later chats. Do not save secrets, one-off task details or file contents.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', description: 'One sentence, at most 600 characters.' } },
        required: ['text'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    {
      name: 'forget',
      description: 'Remove one remembered note. Give its id when you know it, or the words that identify it.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The note id, when the person gave one.' },
          text: { type: 'string', description: 'Words from the note to remove.' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    {
      name: 'search_chats',
      description: 'Search the person’s saved chats on this computer and return short snippets. Use it when the person asks what was decided or said in an earlier conversation. It only reads.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Words to find. At least two characters.' },
          limit: { type: 'number', description: 'How many chats to return, 1 to 20. Default 5.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    {
      name: PROPOSE_MEMORY_TOOL,
      description: 'Suggest one short, lasting fact about the person for the chat card. This saves nothing: the person presses Save there. Use it only in an end-of-turn review, not when the person asked you to remember something (use remember for that).',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', description: 'One sentence, at most 600 characters.' } },
        required: ['text'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    {
      name: PROPOSE_SKILL_TOOL,
      description: 'Suggest a reusable skill for the chat card. This saves nothing: the person presses Save there. Use it only in an end-of-turn review, not when the person asked you to learn or save a procedure.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'A short name, at most 80 characters.' },
          description: { type: 'string', description: 'One line that says when the skill is useful.' },
          instructions: { type: 'string', description: 'The steps, at most 20,000 characters.' },
        },
        required: ['name', 'description', 'instructions'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    ...(config().githubToken ? [
      {
        name: 'github_list_issues',
        description: 'List issues in a GitHub repository connected to this profile. It only reads. Pull requests are not included.',
        inputSchema: {
          type: 'object',
          properties: {
            repo: { type: 'string', description: 'owner/name, or a github.com address.' },
            state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Which issues to list. Default open.' },
            limit: { type: 'number', description: 'How many to return, 1 to 100. Default 20.' },
          },
          required: ['repo'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: 'github_get_issue',
        description: 'Read one GitHub issue and its comments. Use it before changing code for a reported problem. It only reads.',
        inputSchema: {
          type: 'object',
          properties: {
            repo: { type: 'string', description: 'owner/name, or a github.com address.' },
            number: { type: 'number', description: 'The issue number.' },
          },
          required: ['repo', 'number'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: 'github_push_branch',
        description: 'Push the current branch of a project to its GitHub origin. Use it after committing the changes and before opening a pull request. The saved GitHub token is used by the host, never shown to the model.',
        inputSchema: {
          type: 'object',
          properties: {
            folder: { type: 'string', description: 'The project folder. Optional when this profile has one project.' },
            branch: { type: 'string', description: 'The branch to push. Optional when the folder is on that branch already.' },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false },
      },
      {
        name: 'github_get_pull_request',
        description: 'Read one GitHub pull request with its body, reviews, conversation comments and review comments. Use it after opening a pull request to check feedback and before answering it. It only reads.',
        inputSchema: {
          type: 'object',
          properties: {
            repo: { type: 'string', description: 'owner/name, or a github.com address.' },
            number: { type: 'number', description: 'The pull request number.' },
          },
          required: ['repo', 'number'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: 'github_create_pull_request',
        description: 'Open a GitHub pull request from a branch that is already pushed. The title starts with its area in square brackets ([Engine], [GUI], [TUI], [Benchmark], [Docs] or [Other]), then a short description. The body must follow CONTRIBUTING.md with these lines: "Problem and result:", "Approach:", "Validation:", "Passed:", "Failed:", "Not run:" and "Limits:", each with real content and no placeholders. It changes GitHub, so Manual mode asks first.',
        inputSchema: {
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
        annotations: { readOnlyHint: false },
      },
      {
        name: 'github_comment_pull_request',
        description: 'Comment on a GitHub pull request, or reply to one review comment when reply_to is given. Use it to answer reviews and comments, and say what you changed or what still needs a decision. It changes GitHub, so Manual mode asks first.',
        inputSchema: {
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
        annotations: { readOnlyHint: false },
      },
    ] : []),
    {
      name: 'save_skill',
      description: 'Save a reusable skill the person can review in Skills. Use it when the person asks you to learn, save or remember a procedure. Write the steps so a future chat can follow them without this conversation. Do not include secrets or one-off paths.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'A short name, at most 80 characters.' },
          description: { type: 'string', description: 'One line that says when the skill is useful.' },
          instructions: { type: 'string', description: 'The steps, at most 20,000 characters.' },
        },
        required: ['name', 'description', 'instructions'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
  ];
  return config().reviewTurn === true ? tools : tools.filter(tool => !PROPOSE_TOOLS.has(tool.name));
}

async function call(name, args = {}) {
  const cfg = config();
  if (PROPOSE_TOOLS.has(name) && cfg.reviewTurn !== true) {
    throw new Error('The end-of-turn review is off. Turn it on in Settings, Tools.');
  }
  if (name === 'remember') {
    if (!cfg.memoryFile) throw new Error('Memory is not available in this install.');
    const result = addMemory(cfg.memoryFile, args.text);
    const now = memoryList(cfg.memoryFile);
    return result.duplicate
      ? `That note is already remembered. ${now.entries.length} note${now.entries.length === 1 ? '' : 's'} kept.`
      : `Remembered. ${now.entries.length} note${now.entries.length === 1 ? '' : 's'} kept (${now.chars}/${now.maxChars} characters).`;
  }
  if (name === 'forget') {
    if (!cfg.memoryFile) throw new Error('Memory is not available in this install.');
    const id = String(args.id ?? '').trim();
    const text = String(args.text ?? '').trim();
    if (!id && !text) throw new Error('Give the note id or words from the note.');
    const result = removeMemory(cfg.memoryFile, id || text);
    return `Forgot: ${result.removed.text}`;
  }
  if (name === 'search_chats') {
    const query = String(args.query ?? '').trim();
    const results = searchChats({ dir: cfg.chatsDir, query, limit: Number(args.limit) || 5 });
    return { text: chatSearchText(results, query), structuredContent: chatSearchData(results, query) };
  }
  if (name === PROPOSE_MEMORY_TOOL) {
    const proposal = proposalFor(PROPOSE_MEMORY, args);
    if (!proposal) throw new Error('Write one short note, at most 600 characters.');
    if (cfg.memoryFile && readMemory(cfg.memoryFile).entries.some(entry => entry.text.toLowerCase() === proposal.text.toLowerCase())) {
      return 'That note is already remembered, so there is nothing to suggest.';
    }
    return proposalReply(proposal);
  }
  if (name === PROPOSE_SKILL_TOOL) {
    const proposal = proposalFor(PROPOSE_SKILL, args);
    if (!proposal) throw new Error('Give the skill a name, say when it is useful, and write its steps.');
    const id = skillSlug(proposal.name);
    if (!id) throw new Error('Give the skill a name with letters.');
    if (cfg.createdSkillsDir && existsSync(join(cfg.createdSkillsDir, id))) {
      return 'A skill with that name is already saved, so there is nothing to suggest.';
    }
    return proposalReply(proposal);
  }
  if (name === 'github_list_issues') {
    if (!cfg.githubToken) throw new Error('Connect GitHub in Settings first.');
    const repo = githubRepo(args.repo);
    const issues = await githubIssues(cfg.githubToken, repo, { state: args.state, limit: args.limit });
    const text = issues.length
      ? issues.map(item => `#${item.number} ${item.title} (${item.state}${item.labels.length ? ` · ${item.labels.join(', ')}` : ''})`).join('\n')
      : `No ${args.state === 'all' ? '' : `${args.state ?? 'open'} `}issues in ${repo.owner}/${repo.repo}.`;
    return { text, structuredContent: { kind: 'github_list_issues', repo: `${repo.owner}/${repo.repo}`, issues } };
  }
  if (name === 'github_get_issue') {
    if (!cfg.githubToken) throw new Error('Connect GitHub in Settings first.');
    const repo = githubRepo(args.repo);
    const item = await githubIssue(cfg.githubToken, repo, args.number);
    const comments = item.commentsList.map(comment => `${comment.author}: ${comment.body}`).join('\n\n');
    const text = `#${item.number} ${item.title}\nState: ${item.state}\n\n${item.body}${comments ? `\n\nComments:\n${comments}` : ''}`;
    return { text, structuredContent: { kind: 'github_get_issue', repo: `${repo.owner}/${repo.repo}`, issue: item } };
  }
  if (name === 'github_push_branch') {
    if (!cfg.githubToken) throw new Error('Connect GitHub in Settings first.');
    const project = workspaceFor(cfg, args.folder);
    const pushed = await pushProjectBranch({ cwd: project.path, token: cfg.githubToken, branch: args.branch });
    return { text: `Pushed ${pushed.branch} to ${pushed.remote}.`, structuredContent: { kind: 'github_push_branch', ...pushed, folder: project.path } };
  }
  if (name === 'github_get_pull_request') {
    if (!cfg.githubToken) throw new Error('Connect GitHub in Settings first.');
    const repo = githubRepo(args.repo);
    const pull = await githubPullRequest(cfg.githubToken, repo, args.number);
    return { text: formatPullRequestText(pull), structuredContent: { kind: 'github_get_pull_request', repo: `${repo.owner}/${repo.repo}`, pull } };
  }
  if (name === 'github_create_pull_request') {
    if (!cfg.githubToken) throw new Error('Connect GitHub in Settings first.');
    const repo = githubRepo(args.repo);
    const pull = await githubCreatePullRequest(cfg.githubToken, repo, { title: args.title, body: args.body, head: args.head, base: args.base });
    return { text: `Opened pull request #${pull.number}: ${pull.title}\n${pull.url}`, structuredContent: { kind: 'github_create_pull_request', repo: `${repo.owner}/${repo.repo}`, pull } };
  }
  if (name === 'github_comment_pull_request') {
    if (!cfg.githubToken) throw new Error('Connect GitHub in Settings first.');
    const repo = githubRepo(args.repo);
    const comment = await githubCommentPullRequest(cfg.githubToken, repo, { number: args.number, body: args.body, replyTo: args.reply_to });
    const text = comment.replyTo
      ? `Replied to review comment ${comment.replyTo} on pull request #${args.number}: ${comment.url || 'posted'}`
      : `Commented on pull request #${args.number}: ${comment.url || 'posted'}`;
    return { text, structuredContent: { kind: 'github_comment_pull_request', repo: `${repo.owner}/${repo.repo}`, comment } };
  }
  if (name === 'save_skill') {
    if (!cfg.createdSkillsDir || !cfg.liveSkillsDir) throw new Error('Skills are not available in this install.');
    const name = String(args.name ?? '').trim().slice(0, 80);
    const description = clip(args.description, 400);
    const instructions = String(args.instructions ?? '').trim();
    if (!name) throw new Error('Give the skill a name.');
    if (!instructions) throw new Error('Write the steps the skill should follow.');
    if (instructions.length > 20000) throw new Error('The instructions are too long (20,000 characters at most).');
    const id = writeCreatedSkill(cfg.createdSkillsDir, { name, description, body: instructions });
    // The Harness watches the live folder; write this one skill there without touching the others.
    const live = join(cfg.liveSkillsDir, id);
    mkdirSync(live, { recursive: true });
    writeFileSync(join(live, 'SKILL.md'), skillFileText({ name: id, title: name, description, body: instructions }));
    return `Saved the skill “${name}”. It is in Skills, and the next message can use it.`;
  }
  throw new Error(`Unknown tool: ${name}`);
}

const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return;
  try {
    if (method === 'initialize') {
      send({ id, result: { protocolVersion: params?.protocolVersion ?? '2024-11-05', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'nostroma-agent', version: '1.0.0' } } });
      return;
    }
    if (method === 'ping') { send({ id, result: {} }); return; }
    if (method === 'tools/list') { send({ id, result: { tools: toolList() } }); return; }
    if (method === 'tools/call') {
      const name = String(params?.name ?? '');
      try {
        const result = await call(name, params?.arguments ?? {});
        const text = typeof result === 'string' ? result : result.text;
        const structuredContent = typeof result === 'object' && result ? result.structuredContent : null;
        send({ id, result: { content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}) } });
      } catch (error) {
        send({ id, result: { isError: true, content: [{ type: 'text', text: String(error?.message ?? error) }] } });
      }
      return;
    }
    send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (error) {
    send({ id, error: { code: -32603, message: String(error?.message ?? error) } });
  }
}

createInterface({ input: process.stdin }).on('line', line => { void handle(line); }).on('close', () => process.exit(0));
