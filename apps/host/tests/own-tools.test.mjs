/**
 * P1.2: the own tool registry. Tests cover registration, enabled/available schemas, canonical
 * argument normalisation and coercion, validation errors and caught handler errors. No file or
 * shell tools are registered yet; the tests use small definitions with the same contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwnTools } from '../server/agent/own-tools.mjs';

function testTools(extra = {}) {
  const calls = [];
  const definitions = [
    {
      name: 'read', group: 'files', description: 'Read a file.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string' },
          offset: { type: 'integer', minimum: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 2000 },
        },
        required: ['file_path'],
      },
      execute: async (args, context) => { calls.push({ tool: 'read', args, context }); return { ok: true, file: args.file_path, offset: args.offset ?? 1 }; },
    },
    {
      name: 'glob', group: 'find', description: 'Find files by name.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string', minLength: 1 }, path: { type: 'string' } },
        required: ['pattern'],
      },
      execute: async args => ({ ok: true, files: [args.pattern, args.path ?? '.'] }),
    },
    {
      name: 'pwsh', group: 'shell', description: 'Run a command in PowerShell.',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
      available: context => context.platform === 'win32',
      execute: async () => ({ ok: true }),
    },
    {
      name: 'bash', group: 'shell', description: 'Run a command in bash.',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
      available: context => context.platform !== 'win32',
      execute: async () => ({ ok: true }),
    },
    {
      name: 'flagged', group: 'files', description: 'Available only when asked.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      available: context => context.allowFlagged === true,
      execute: async () => ({ ok: true }),
    },
    {
      name: 'explodes_available', description: 'Broken availability check.',
      parameters: { type: 'object', properties: {} },
      available: () => { throw new Error('availability failed'); },
      execute: async () => ({ ok: true }),
    },
    {
      name: 'boom', description: 'Throws.',
      parameters: { type: 'object', properties: { text: { type: 'string' } } },
      execute: async () => { throw new Error('the handler failed'); },
    },
    {
      name: 'cyclic', description: 'Returns a value JSON cannot encode.',
      parameters: { type: 'object', properties: {} },
      execute: async () => { const value = {}; value.self = value; return value; },
    },
    {
      name: 'nothing', description: 'Returns undefined.',
      parameters: { type: 'object', properties: {} },
      execute: async () => undefined,
    },
    {
      name: 'echo', description: 'Echoes the coerced arguments.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          count: { type: 'integer' },
          ratio: { type: 'number' },
          enabled: { type: 'boolean' },
          tags: { type: 'array', items: { type: 'integer' } },
        },
        required: ['name'],
      },
      execute: async args => ({ ok: true, args }),
    },
  ];
  const registry = createOwnTools({ definitions, tools: () => ({ off: new Set() }), ...extra });
  return { registry, calls };
}

test('own tools: openAiSchemas lists only enabled and available tools with canonical schemas', () => {
  const { registry } = testTools({ platform: 'win32' });
  const schemas = registry.openAiSchemas({ workspace: 'C:/project' });
  const names = schemas.map(schema => schema.function.name);
  assert.deepEqual(names, ['read', 'glob', 'pwsh', 'boom', 'cyclic', 'nothing', 'echo']);
  assert.equal(names.includes('bash'), false, 'the other platform shell is not offered');
  assert.equal(names.includes('flagged'), false, 'unavailable tools never enter the model schema');
  assert.equal(names.includes('explodes_available'), false, 'a failing availability check keeps the tool out');
  const read = schemas.find(schema => schema.function.name === 'read');
  assert.equal(read.type, 'function');
  assert.equal(read.function.description, 'Read a file.');
  assert.deepEqual(Object.keys(read.function.parameters.properties), ['file_path', 'offset', 'limit']);
  assert.deepEqual(read.function.parameters.required, ['file_path']);
  assert.equal(JSON.stringify(read.function.parameters).includes('"path"'), false, 'the model sees only canonical names');
  assert.deepEqual(registry.names({ platform: 'linux' }), ['read', 'glob', 'bash', 'boom', 'cyclic', 'nothing', 'echo']);
  assert.equal(registry.names({ platform: 'linux', allowFlagged: true }).includes('flagged'), true);
});

test('own tools: switched-off Settings groups remove their tools from the schema and refuse calls', async () => {
  const { registry, calls } = testTools({ platform: 'linux' });
  const ctx = { tools: { off: new Set(['files', 'find']) } };
  assert.deepEqual(registry.names(ctx), ['bash', 'boom', 'cyclic', 'nothing', 'echo']);
  assert.equal(registry.isAvailable('read', ctx), false);
  const refused = JSON.parse(await registry.runTool('read', { file_path: 'a.txt' }, ctx));
  assert.deepEqual(refused, { ok: false, error: { code: 'tool_unavailable', message: 'The tool "read" is not available now.' } });
  assert.equal(calls.length, 0, 'a switched-off tool never runs');

  const fromProvider = testTools({ platform: 'linux', tools: () => ({ off: new Set(['shell']) }) });
  assert.equal(fromProvider.registry.isAvailable('bash', {}), false);
  assert.equal(fromProvider.registry.isAvailable('read', {}), true);
  fromProvider.registry.setTools(() => ({ off: new Set(['find']) }));
  assert.equal(fromProvider.registry.isAvailable('glob', {}), false);
  assert.equal(fromProvider.registry.isAvailable('bash', {}), true);
});

test('own tools: argument aliases and numeric strings are coerced before the handler sees them', async () => {
  const { registry, calls } = testTools({ platform: 'linux' });
  const result = JSON.parse(await registry.runTool('read', '{"path":"notes.txt","offset":"12","limit":" 5 "}', { workspace: '/repo' }));
  assert.deepEqual(result, { ok: true, file: 'notes.txt', offset: 12 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, { file_path: 'notes.txt', offset: 12, limit: 5 });
  assert.equal(calls[0].context.workspace, '/repo');

  const echoed = JSON.parse(await registry.runTool('echo', { name: 'x', count: '7', ratio: '1.5', enabled: true, tags: ['1', '2'] }));
  assert.deepEqual(echoed.args, { name: 'x', count: 7, ratio: 1.5, enabled: true, tags: [1, 2] });
  const local = { local: true };
  assert.deepEqual(JSON.parse(await registry.runTool('echo', { name: 'x', enabled: 'true' }, local)).args.enabled, true);
  assert.deepEqual(JSON.parse(await registry.runTool('echo', { name: 'x', enabled: 'false' }, local)).args.enabled, false);
  assert.deepEqual(JSON.parse(await registry.runTool('echo', { name: 'x', enabled: '' }, local)).args.enabled, false, 'an empty optional flag becomes false for local models');
  const badFlag = JSON.parse(await registry.runTool('echo', { name: 'x', enabled: 'yes' }, local));
  assert.equal(badFlag.error.code, 'invalid_arguments');
  assert.match(badFlag.error.message, /expects "enabled" to be true or false/);
  for (const enabled of ['true', 'false', '']) {
    const strict = JSON.parse(await registry.runTool('echo', { name: 'x', enabled }, { local: false }));
    assert.equal(strict.error.code, 'invalid_arguments', 'non-local models keep strict boolean arguments');
    assert.match(strict.error.message, /expects "enabled" to be true or false/);
  }
  assert.equal(JSON.parse(await registry.runTool('echo', { name: 'x', enabled: false }, { local: false })).args.enabled, false, 'a real boolean works for every target');

  const glob = JSON.parse(await registry.runTool('glob', { pattern: '*.js', path: 'src' }));
  assert.deepEqual(glob, { ok: true, files: ['*.js', 'src'] }, 'a schema that declares path keeps it as path');
});

test('own tools: bad arguments return readable JSON errors and never reach the handler', async () => {
  const { registry, calls } = testTools({ platform: 'linux' });
  const unknown = JSON.parse(await registry.runTool('nope', '{}'));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'unknown_tool');
  assert.match(unknown.error.message, /nope/);

  const malformed = JSON.parse(await registry.runTool('read', '{not json'));
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error.code, 'invalid_arguments');
  assert.match(malformed.error.message, /not valid JSON/);

  const arrayArgs = JSON.parse(await registry.runTool('read', '[]'));
  assert.equal(arrayArgs.error.code, 'invalid_arguments');

  const missing = JSON.parse(await registry.runTool('read', { offset: 1 }));
  assert.equal(missing.error.code, 'invalid_arguments');
  assert.equal(missing.error.message, 'The tool "read" needs "file_path".');

  const extra = JSON.parse(await registry.runTool('read', { file_path: 'a.txt', surprise: true }));
  assert.equal(extra.error.code, 'invalid_arguments');
  assert.equal(extra.error.message, 'The tool "read" does not accept "surprise".');

  const wrongType = JSON.parse(await registry.runTool('read', { file_path: 42 }));
  assert.equal(wrongType.error.code, 'invalid_arguments');
  assert.match(wrongType.error.message, /expects "file_path" to be text/);

  const badInteger = JSON.parse(await registry.runTool('read', { file_path: 'a.txt', offset: '2.5' }));
  assert.equal(badInteger.error.code, 'invalid_arguments');
  assert.match(badInteger.error.message, /expects "offset" to be a whole number/);

  const tooSmall = JSON.parse(await registry.runTool('read', { file_path: 'a.txt', offset: '0' }));
  assert.equal(tooSmall.error.code, 'invalid_arguments');
  assert.match(tooSmall.error.message, /at least 1/);

  const tooLarge = JSON.parse(await registry.runTool('read', { file_path: 'a.txt', limit: '5000' }));
  assert.equal(tooLarge.error.code, 'invalid_arguments');
  assert.match(tooLarge.error.message, /at most 2000/);

  const bothAliases = JSON.parse(await registry.runTool('read', { path: 'a.txt', file_path: 'b.txt' }));
  assert.equal(bothAliases.error.code, 'invalid_arguments');
  assert.match(bothAliases.error.message, /does not accept "path"/);

  assert.equal(calls.length, 0, 'no invalid call reaches a handler');
});

test('own tools: handler values become one JSON string and thrown or non-JSON failures stay inside', async () => {
  const { registry, calls } = testTools({ platform: 'linux' });
  const ok = await registry.runTool('read', { file_path: 'a.txt' });
  assert.equal(typeof ok, 'string');
  assert.deepEqual(JSON.parse(ok), { ok: true, file: 'a.txt', offset: 1 });
  assert.equal(calls.length, 1);

  assert.equal(await registry.runTool('nothing', {}), 'null');
  const thrown = JSON.parse(await registry.runTool('boom', {}));
  assert.deepEqual(thrown, { ok: false, error: { code: 'tool_error', message: 'the handler failed' } });
  const cyclic = JSON.parse(await registry.runTool('cyclic', {}));
  assert.equal(cyclic.ok, false);
  assert.equal(cyclic.error.code, 'tool_error');
  assert.match(cyclic.error.message, /could not be turned into JSON/);
  assert.equal(registry.isAvailable('explodes_available', {}), false);
  assert.equal(JSON.parse(await registry.runTool('explodes_available', {})).error.code, 'tool_unavailable');
});

test('own tools: invalid definitions are refused at registration', () => {
  const registry = createOwnTools();
  const base = { name: 'read', description: 'Read.', parameters: { type: 'object', properties: {} }, execute: async () => ({}) };
  registry.register(base);
  assert.throws(() => registry.register(base), /already registered/);
  assert.throws(() => registry.register({ ...base, name: 'Read!' }), /tool name/);
  assert.throws(() => registry.register({ ...base, name: 'blank', description: '  ' }), /needs a description/);
  assert.throws(() => registry.register({ ...base, name: 'noexec', execute: null }), /execute handler/);
  assert.throws(() => registry.register({ ...base, name: 'noschema', parameters: { type: 'string' } }), /object JSON schema/);
  assert.throws(() => registry.register({ ...base, name: 'badgroup', group: '' }), /invalid group/);
  assert.equal(registry.get('read').name, 'read');
  assert.equal(registry.get('missing'), null);
});
