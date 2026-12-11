#!/usr/bin/env node
/**
 * The app's own tools for the agent: memory, chat recall and learning a skill.
 *
 * The Harness starts this file as a stdio MCP server (the same transport as the person's own tools). The host writes a
 * small JSON file with the folders this server may touch:
 *
 *   { memoryFile, chatsDir, createdSkillsDir, liveSkillsDir }
 *
 * The tools are deliberately plain:
 *   remember       add one lasting note (bounded, editable in Skills)
 *   forget         remove one note by id or by words
 *   search_chats   read the saved chats and return short snippets
 *   save_skill     write a SKILL.md the person can review in Skills
 *
 * Nothing here talks to a model. A write is one file operation; the approval gate asks the person in Manual mode
 * before it runs. Errors are returned as text, never printed to stdout (stdout is the JSON-RPC channel).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { addMemory, memoryList, removeMemory } from '../memory.mjs';
import { chatSearchText, searchChats } from '../chat-search.mjs';
import { skillFileText, skillSlug, writeCreatedSkill } from '../skill-files.mjs';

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

function toolList() {
  return [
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
}

async function call(name, args = {}) {
  const cfg = config();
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
    return chatSearchText(results, query);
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
        const text = await call(name, params?.arguments ?? {});
        send({ id, result: { content: [{ type: 'text', text }] } });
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
