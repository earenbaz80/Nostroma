/**
 * Local XML tool-call fallback: Qwen-style tool markup in visible content becomes real tool calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocalXmlToolCalls } from '../server/agent/own-local.mjs';

test('local XML calls: tool_call/function/parameter blocks parse into complete tool calls', () => {
  const raw = [
    'I will inspect the file.\n',
    '<tool_call>\n<function=read>\n<parameter=file_path>\nsrc/money.js\n</parameter>\n</function>\n</tool_call>\n',
    '<tool_call>\n<function=edit>\n<parameter=file_path>\nsrc/money.js\n</parameter>\n<parameter=old_string>\n  return a;\n</parameter>\n<parameter=new_string>\n  return b;\n</parameter>\n</function>\n</tool_call>',
  ].join('');
  const parsed = parseLocalXmlToolCalls(raw);
  assert.equal(parsed.calls.length, 2);
  assert.equal(parsed.calls[0].name, 'read');
  assert.deepEqual(JSON.parse(parsed.calls[0].arguments), { file_path: 'src/money.js' });
  assert.equal(parsed.calls[1].name, 'edit');
  assert.deepEqual(JSON.parse(parsed.calls[1].arguments), {
    file_path: 'src/money.js', old_string: '  return a;', new_string: '  return b;',
  });
  assert.equal(parsed.content, 'I will inspect the file.');
  const bare = parseLocalXmlToolCalls('<function=glob><parameter=pattern>**/*</parameter></function>');
  assert.equal(bare.calls.length, 1);
  assert.equal(bare.calls[0].name, 'glob');
  assert.deepEqual(JSON.parse(bare.calls[0].arguments), { pattern: '**/*' });
  assert.deepEqual(parseLocalXmlToolCalls('plain text'), { calls: [], content: 'plain text' });
  assert.deepEqual(parseLocalXmlToolCalls('<tool_call><function=read>'), { calls: [], content: '<tool_call><function=read>' });
});
