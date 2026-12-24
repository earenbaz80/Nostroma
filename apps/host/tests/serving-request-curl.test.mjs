// The request drawer's "Copy as cURL" (#plan 05, item 6): one builder repeats a request's endpoint, model and key
// header, with the body shape that endpoint takes. The prompt is not kept, so the body is a placeholder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';

// a Windows checkout with core.autocrlf (GitHub's runners) has CRLF line ends: the source checks below match LF
const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const load = async name => {
  const { code } = await transform(src(name), { loader: 'ts', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
};

const bodyOf = curl => JSON.parse(curl.slice(curl.indexOf("-d '") + 4, -1));

test('the curl repeats the endpoint and model, with the body shape that endpoint takes', async () => {
  const { requestCurl } = await load('lib/request-curl.ts');
  const chat = requestCurl({ baseUrl: 'http://127.0.0.1:47831', endpoint: '/v1/chat/completions', model: 'qwen-flash', apiKey: true });
  assert.match(chat, /^curl http:\/\/127\.0\.0\.1:47831\/v1\/chat\/completions \\\n {2}-H 'Content-Type: application\/json' \\\n {2}-H 'Authorization: Bearer YOUR_API_KEY' \\\n {2}-d '/);
  assert.deepEqual(bodyOf(chat), { model: 'qwen-flash', messages: [{ role: 'user', content: 'Hello' }] });

  const anthropic = requestCurl({ baseUrl: 'http://127.0.0.1:47831', endpoint: '/v1/messages', model: 'qwen-flash', apiKey: false });
  assert.deepEqual(bodyOf(anthropic), { model: 'qwen-flash', max_tokens: 256, messages: [{ role: 'user', content: 'Hello' }] });

  const responses = requestCurl({ baseUrl: 'http://127.0.0.1:47831', endpoint: '/v1/responses', model: 'qwen-flash', apiKey: false });
  assert.deepEqual(bodyOf(responses), { model: 'qwen-flash', input: 'Hello', store: false });
});

test('no key header when the server asks for no key, and one slash between the address and the path', async () => {
  const { requestCurl } = await load('lib/request-curl.ts');
  const open = requestCurl({ baseUrl: 'http://127.0.0.1:47831/', endpoint: 'v1/chat/completions', model: 'qwen-flash', apiKey: false });
  assert.doesNotMatch(open, /Authorization/);
  assert.match(open, /^curl http:\/\/127\.0\.0\.1:47831\/v1\/chat\/completions /);
});

test('the request details offer the copy, and the connection guide builds its template with the same function', () => {
  const page = src('screens/Serving.tsx');
  assert.match(page, /import \{ requestCurl \} from '\.\.\/lib\/request-curl';/);
  assert.match(page, /const code = requestCurl\(\{ baseUrl: serving\.baseUrl, endpoint: protocol === 'responses' \? '\/responses' : serving\.endpoints\[protocol\]/, 'the guide no longer carries a second template');
  const drawer = page.slice(page.indexOf('title={tr("Request details")}'));
  assert.match(drawer.slice(0, drawer.indexOf('</Dialog>')), /<CopyBtn text=\{selectedCurl\} label="Request template" title=\{tr\("Copy request template"\)\}\/>/);
  assert.match(page, /const selectedCurl = selected \? requestCurl\(\{ baseUrl: serving\.baseUrl, endpoint: selected\.endpoint, model: selected\.model \|\| loaded\?\.apiModelId \|\| 'YOUR_MODEL_ID'/);
});
