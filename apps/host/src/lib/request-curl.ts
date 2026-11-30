/** The curl a person pastes to send the same kind of request again: the endpoint, the model that answered and the
 * key header only when the server asks for one. The prompt itself is not kept (the request details say so), so the
 * body is a placeholder of the shape that endpoint takes. One builder for the connection guide and for a request's
 * details, so the two cannot drift. */
export function requestCurl({ baseUrl, endpoint, model, apiKey }: { baseUrl: string; endpoint: string; model: string; apiKey: boolean }): string {
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  const body = /\/responses\/?$/.test(path) ? { model, input: 'Hello', store: false }
    : /\/messages\/?$/.test(path) ? { model, max_tokens: 256, messages: [{ role: 'user', content: 'Hello' }] }
    : { model, messages: [{ role: 'user', content: 'Hello' }] };
  return `curl ${url} \\\n  -H 'Content-Type: application/json'${apiKey ? " \\\n  -H 'Authorization: Bearer YOUR_API_KEY'" : ''} \\\n  -d '${JSON.stringify(body, null, 2)}'`;
}
