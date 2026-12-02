/** The reader behind Settings -> Tools -> mcpservers.org: what a page's answer turns into, and what is refused. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { lookup, pageAddress, read } from '../server/mcp-directory.mjs';

/* The shape of the site's answer, cut down to one page: another hit first, then this page's front matter, its
   body and its config. */
const page = 'https://mcpservers.org/servers/playwright-mcp-server';
const answer = [
  '# Search results for: "playwright-mcp-server"',
  '',
  '## https://mcpservers.org/servers/other/mcp (score: 0.9)',
  '',
  '# Another MCP',
  '',
  '---',
  '',
  `## ${page} (score: 0.985)`,
  '',
  '---',
  'description: Official Playwright MCP server for browser automation.',
  'title: Official Playwright MCP Server | Awesome MCP Servers',
  '---',
  '',
  '# Playwright MCP',
  '',
  'official',
  '',
  'Official Playwright MCP server for browser automation.',
  '',
  '```js',
  '{',
  '  "mcpServers": {',
  '    "playwright": {',
  '      "command": "npx",',
  '      "args": ["@playwright/mcp@latest"]',
  '    }',
  '  }',
  '}',
  '```',
  '',
].join('\n');

test('a server page fills in its name, its description and the command the page shows', () => {
  const found = read(answer, page);
  assert.equal(found.page, page);
  assert.equal(found.name, 'Playwright MCP');
  assert.equal(found.description, 'Official Playwright MCP server for browser automation.');
  assert.equal(found.command, 'npx');
  assert.deepEqual(found.args, ['@playwright/mcp@latest']);
  assert.equal(found.address, '');
});

test('a remote server fills in its address instead of a program', () => {
  const remote = answer.replace('"command": "npx",\n      "args": ["@playwright/mcp@latest"]', '"url": "https://mcp.example.com/mcp"');
  const found = read(remote, page);
  assert.equal(found.command, '');
  assert.deepEqual(found.args, []);
  assert.equal(found.address, 'https://mcp.example.com/mcp');
});

test('a page split into several hits keeps its config, even when a later hit carries it', () => {
  const later = [
    answer.replace(/```js[\s\S]*?```/, ''),
    '',
    `## ${page} (score: 0.507)`,
    '',
    '# For VS Code',
    '',
    '```js',
    '{ "mcpServers": { "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] } } }',
    '```',
    '',
  ].join('\n');
  const found = read(later, page);
  assert.equal(found.command, 'npx');
  assert.deepEqual(found.args, ['@playwright/mcp@latest']);
  assert.equal(found.name, 'Playwright MCP');
});

test('the config is taken from a part the site indexed in another language, and the prose from the English page', () => {
  const localised = [
    answer.replace(/```js[\s\S]*?```/, ''),
    '',
    '## https://mcpservers.org/id/servers/playwright-mcp-server (score: 0.658)',
    '',
    '## Playwright MCP',
    '',
    '```js',
    '{ "mcpServers": { "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] } } }',
    '```',
    '',
  ].join('\n');
  const found = read(localised, page);
  assert.equal(found.name, 'Playwright MCP');
  assert.equal(found.description, 'Official Playwright MCP server for browser automation.');
  assert.equal(found.command, 'npx');
  assert.deepEqual(found.args, ['@playwright/mcp@latest']);
});

test('a page that names no config keeps its name and description, and no program is made up', () => {
  const found = read(answer.replace(/```js[\s\S]*?```/, ''), page);
  assert.equal(found.name, 'Playwright MCP');
  assert.equal(found.command, '');
  assert.equal(found.address, '');
});

test('only a page under /servers/ is read, localised or not, and nothing else is fetched', async () => {
  assert.deepEqual(pageAddress('https://mcpservers.org/ja/servers/playwright-mcp-server'), { page, path: 'playwright-mcp-server' });
  assert.equal(pageAddress('https://example.com/servers/x'), null);
  assert.equal(pageAddress('https://mcpservers.org/category/web-scraping'), null);
  let fetched = 0;
  await assert.rejects(lookup('https://example.com/', async () => { fetched += 1; throw new Error('no'); }), /mcpservers\.org/);
  assert.equal(fetched, 0, 'nothing is fetched for an address that is not a server page');
});

test('the page is asked through the site search API, and a missing page is an error', async () => {
  const asked = [];
  const found = await lookup(page, async (url) => {
    asked.push(url);
    return { ok: true, text: async () => answer };
  });
  assert.equal(asked.length, 1);
  assert.equal(asked[0], 'https://mcpservers.org/.well-known/search?q=playwright-mcp-server');
  assert.equal(found.name, 'Playwright MCP');
  await assert.rejects(lookup(page, async () => ({ ok: true, text: async () => '# nothing here' })), /not found/);
  await assert.rejects(lookup(page, async () => ({ ok: false, status: 503 })), /503/);
});
