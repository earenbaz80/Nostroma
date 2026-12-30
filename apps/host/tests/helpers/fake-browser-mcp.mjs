/**
 * A tiny stand-in for Playwright's MCP server (@playwright/mcp) for the own runtime tests.
 * It speaks newline-delimited JSON-RPC over stdio, records how it was started and which tools
 * were called (when NOSTROMA_FAKE_BROWSER_LOG is set), and answers like a browser page would.
 */
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const logFile = process.env.NOSTROMA_FAKE_BROWSER_LOG || '';
const argv = process.argv.slice(2);
const log = entry => { if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`); };
log({ event: 'start', args: argv, headless: argv.includes('--headless') });

const tools = [
  { name: 'browser_navigate', description: 'Navigate to a URL', inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  { name: 'browser_snapshot', description: 'Take a snapshot of the page', inputSchema: { type: 'object', properties: {} } },
  { name: 'browser_take_screenshot', description: 'Take a screenshot of the page', inputSchema: { type: 'object', properties: { type: { type: 'string' } } } },
  { name: 'browser_click', description: 'Click an element on the page', inputSchema: { type: 'object', properties: { element: { type: 'string' } } } },
  { name: 'browser_tabs', description: 'List, create, close or select browser tabs', inputSchema: { type: 'object', properties: { action: { type: 'string' } } } },
  { name: 'browser_evaluate', description: 'Evaluate a function on the page', inputSchema: { type: 'object', properties: { function: { type: 'string' } } } },
];

function callTool(name, args = {}) {
  log({ event: 'call', name, args });
  if (name === 'browser_navigate') return { content: [{ type: 'text', text: `Page title: Nostroma browser test\nUrl: ${args.url ?? ''}` }] };
  if (name === 'browser_snapshot') return { content: [{ type: 'text', text: 'Hello from the browser test' }] };
  if (name === 'browser_take_screenshot') return { content: [{ type: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lGMX7QAAAABJRU5ErkJggg==', mimeType: 'image/png' }] };
  if (name === 'browser_click') return { content: [{ type: 'text', text: `Clicked on the page: ${args.element ?? ''}` }] };
  if (name === 'browser_tabs') return { content: [{ type: 'text', text: `Tabs: 1 (action ${args.action ?? 'list'})` }] };
  if (name === 'browser_evaluate') return { content: [{ type: 'text', text: `Evaluated: ${args.function ?? ''}` }] };
  return { isError: true, content: [{ type: 'text', text: `Unknown browser tool: ${name}` }] };
}

const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);

createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: message.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake-browser', version: '1' } } });
  } else if (message.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: message.id, result: { tools } });
  } else if (message.method === 'tools/call') {
    send({ jsonrpc: '2.0', id: message.id, result: callTool(message.params?.name, message.params?.arguments ?? {}) });
  } else {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Unknown method: ${message.method}` } });
  }
});
