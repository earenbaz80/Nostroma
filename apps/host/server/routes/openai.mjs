/**
 * The OpenAI-compatible API: /v1/models, chat completions, messages and
 * responses. The host owns the live runtime and the turn function, so they are
 * passed in instead of importing index.mjs (which would be a cycle).
 */
import { nativeGateway } from '../native-gateway.mjs';
import * as serving from '../serving.mjs';
import * as store from '../store.mjs';
import { error, json, readBody, uid } from '../util.mjs';

/** Who a request comes from, for the serving log. */
function clientName(req) {
  const ua = req.headers['user-agent'] ?? '';
  const header = req.headers['x-nostroma-client'];
  if (typeof header === 'string' && header) return header;
  if (/curl/i.test(ua)) return 'curl';
  if (/python|httpx|requests/i.test(ua)) return 'Python client';
  if (/node|undici|axios/i.test(ua)) return 'Node client';
  if (/nostroma/i.test(ua)) return 'Nostroma chat';
  return 'Local client';
}

/** Build the handler with the host state it reads at request time. */
export function createOpenAI({ native, runtimeState, runtimeModels, runTurn }) {
  return async function openai(req, res, path, method) {
    if (!serving.authorized(req)) return error(res, 401, 'Invalid API key');
    if(native.state().instances.length){
      if(path==='/v1/models'&&method==='GET')return json(res,200,{object:'list',data:native.state().instances.filter(i=>i.status==='ready').map(i=>({id:i.apiModelId,object:'model',owned_by:'nostroma',meta:{instanceId:i.id,gpus:i.gpus,label:i.label,aliases:i.aliases}}))});
      if(method==='POST'&&['/v1/chat/completions','/v1/messages','/v1/responses'].includes(path)){if(store.get().serving?.pauseServing)return error(res,503,'New API requests are paused.');if(path==='/v1/responses'&&!native.state().capabilities.responses)return error(res,501,'Update the native Nostroma installation to use the Responses API.');return nativeGateway({req,res,path,body:await readBody(req,12*1024*1024),control:native,serving});}
    }
    if(path==='/v1/responses'&&method==='POST')return error(res,503,'Load a native Nostroma model to use the Responses API.');

    if (path === '/v1/models' && method === 'GET') {
      const runtime=runtimeState();
      return json(res,200,{object:'list',data:runtime.instances.map(i=>({id:i.apiModelId,object:'model',created:Math.floor(new Date(i.loadedAt).getTime()/1000),owned_by:'nostroma',meta:{label:i.family,context:i.memory.context,instanceId:i.id,gpuIds:i.gpuIds,mode:runtime.mode}}))});
    }

    if ((path === '/v1/chat/completions' || path === '/v1/messages') && method === 'POST') {
      if (store.get().serving?.pauseServing) return error(res, 503, 'New API requests are paused. Resume them in Serving.');
      const body = await readBody(req);
      const client = clientName(req);
      const anthropic = path === '/v1/messages';
      // An API client can say which workspace it is acting for; without it, a
      // skill narrowed to one project does not fire.
      const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : null;

      const messages = anthropic
        ? [
            ...(body.system ? [{ role: 'system', content: body.system }] : []),
            ...(body.messages ?? []),
          ]
        : (body.messages ?? []);
      const last = [...messages].reverse().find((m) => m.role === 'user');
      const text =
        typeof last?.content === 'string'
          ? last.content
          : Array.isArray(last?.content)
            ? last.content.map((c) => c.text ?? '').join(' ')
            : '';

      if (!text) return error(res, 400, 'No user message found');

      runtimeState();
      let loaded;
      try{loaded=runtimeModels.resolve(body.model);}
      catch(err){return error(res,409,err.message);}
      loaded={...loaded,id:loaded.apiModelId};

      const id = uid('chatcmpl');
      const created = Math.floor(Date.now() / 1000);
      const wantsStream = body.stream === true;
      const started = Date.now();
      const controller = new AbortController();
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });

      if (!wantsStream) {
        let out = '';
        let usage = { tokensIn: null, tokensOut: null };
        const result = await runTurn({
          message: text,
          runtimeModelId:loaded.apiModelId,
          history: messages.slice(0, -1),
          onFrame: (frame) => {
            if (frame.type === 'delta') out += frame.text;
            if (frame.type === 'done') usage = { tokensIn: frame.tokensIn, tokensOut: frame.tokensOut };
          },
          client,
          req,
          workspaceId,
          signal: controller.signal,
        });
        if (result?.error) return error(res, 500, result.error);
        return anthropic
          ? json(res, 200, {
              id,
              type: 'message',
              role: 'assistant',
              model: loaded.id,
              content: [{ type: 'text', text: out }],
              usage: { input_tokens: usage.tokensIn, output_tokens: usage.tokensOut },
            })
          : json(res, 200, {
              id,
              object: 'chat.completion',
              created,
              model: loaded.id,
              choices: [{ index: 0, message: { role: 'assistant', content: out }, finish_reason: 'stop' }],
              usage: { prompt_tokens: usage.tokensIn, completion_tokens: usage.tokensOut, total_tokens: Number.isFinite(usage.tokensIn) && Number.isFinite(usage.tokensOut) ? usage.tokensIn + usage.tokensOut : null },
            });
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      });
      const write = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);

      if (!anthropic) {
        write({ id, object: 'chat.completion.chunk', created, model: loaded.id, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] });
      } else {
        res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id, role: 'assistant', model: loaded.id } })}\n\n`);
      }

      await runTurn({
        message: text,
        runtimeModelId:loaded.apiModelId,
        history: messages.slice(0, -1),
        workspaceId,
        onFrame: (frame) => {
          if (frame.type === 'delta') {
            if (anthropic) {
              res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: frame.text } })}\n\n`);
            } else {
              write({ id, object: 'chat.completion.chunk', created, model: loaded.id, choices: [{ index: 0, delta: { content: frame.text }, finish_reason: null }] });
            }
          }
          if (frame.type === 'done' && !anthropic) {
            write({ id, object: 'chat.completion.chunk', created, model: loaded.id, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: frame.tokensIn, completion_tokens: frame.tokensOut } });
          }
          if (frame.type === 'error') {
            if (anthropic) res.write(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'api_error', message: frame.message } })}\n\n`);
            else write({ error: { message: frame.message, type: 'server_error' } });
          }
        },
        signal: controller.signal,
        client,
        req,
      });

      if (anthropic) {
        res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
      } else {
        res.write('data: [DONE]\n\n');
      }
      res.end();
      void started;
      return undefined;
    }

    return error(res, 404, `No route for ${method} ${path}`);
  };
}
