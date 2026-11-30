/**
 * The bridge the preview injects ahead of a page's own scripts.
 *
 * One text for two readers: the app builds a page in memory for the sandbox (a
 * code block, a stored artifact) and the host injects the same script into the
 * HTML it serves for a followed project. The frame runs with `sandbox=
 * "allow-scripts"` and no same-origin right, so nothing outside it can read its
 * console or its address; the bridge wraps `console`, listens for uncaught errors
 * and rejected promises, and posts each one to the parent, which is the only
 * reader it has.
 *
 * It also answers two questions the parent cannot ask itself: which document the
 * frame is showing (a link inside the page moves it, while the pane's own address
 * still says the entry page), and what the person had in that document — where it
 * was scrolled, what was typed, what was ticked — so a rewrite can hand the page
 * back as it was instead of handing over a fresh one.
 */

/* One entry is one line in a small strip: a runaway log should not carry a
   whole payload through the channel. */
const LIMIT = 4000;

export const SANDBOX_BRIDGE = `(function () {
  function describe(value) {
    if (typeof value === 'string') return value;
    if (value === null) return 'null';
    if (typeof value === 'undefined') return 'undefined';
    if (typeof value === 'function') return '\\u0192 ' + (value.name || 'anonymous');
    if (typeof value === 'bigint') return String(value) + 'n';
    if (typeof value === 'symbol') return value.toString();
    if (value instanceof Error) return (value.name || 'Error') + ': ' + value.message;
    if (typeof value !== 'object') return String(value);
    var seen = [];
    try {
      return JSON.stringify(value, function (key, inner) {
        if (typeof inner === 'bigint') return String(inner) + 'n';
        if (typeof inner === 'function') return '\\u0192 ' + (inner.name || 'anonymous');
        if (inner && typeof inner === 'object') {
          if (seen.indexOf(inner) !== -1) return '[circular]';
          seen.push(inner);
        }
        return inner;
      }) || String(value);
    } catch (error) {
      return Object.prototype.toString.call(value);
    }
  }
  function send(level, text) {
    try {
      parent.postMessage({ source: 'nostroma-sandbox', level: level, text: String(text).slice(0, ${LIMIT}) }, '*');
    } catch (error) { /* a closed frame has nowhere to report */ }
  }
  /* A new document is a new run: the strip keeps the one before it above a
     separator instead of losing it on every reload. It goes first, so the
     first line of a page that throws still lands under this run. */
  try {
    parent.postMessage({ source: 'nostroma-sandbox', kind: 'run', page: location.pathname, at: Date.now() }, '*');
  } catch (error) { /* a frame with no parent has nowhere to report */ }
  ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      var parts = [];
      for (var index = 0; index < arguments.length; index++) parts.push(describe(arguments[index]));
      send(level, parts.join(' '));
      if (original) original.apply(console, arguments);
    };
  });
  /* The capture phase also sees a script or an image that failed to load; those
     arrive without a message and with the element as the target. */
  window.addEventListener('error', function (event) {
    if (!event.message) {
      var target = event.target;
      if (target && target.tagName) {
        var where = target.src || target.href || '';
        send('error', 'Failed to load <' + target.tagName.toLowerCase() + (where ? ' ' + where : '') + '>');
      }
      return;
    }
    /* Browsers already word these "Uncaught …", a second prefix would be noise. */
    send('error', event.message + (event.lineno ? ' (line ' + event.lineno + ')' : ''));
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    send('error', 'Uncaught (in promise) ' + describe(event.reason));
  });

  /* Which document this is. The parent cannot read it: the frame has no
     same-origin right. */
  function place() {
    try {
      parent.postMessage({ source: 'nostroma-sandbox', kind: 'place', path: location.pathname + location.search }, '*');
    } catch (error) { /* a closed frame has nowhere to report */ }
  }
  function alive(value) { return value !== null && value !== undefined; }
  function capture() {
    var nodes = document.querySelectorAll('input, textarea, select');
    var fields = [];
    for (var index = 0; index < nodes.length; index++) {
      var el = nodes[index];
      var tick = el.type === 'checkbox' || el.type === 'radio';
      fields.push({
        key: (el.id || el.name || el.tagName.toLowerCase()) + ':' + index,
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        name: el.name || '',
        type: el.type || '',
        value: tick ? '' : String(alive(el.value) ? el.value : ''),
        checked: tick ? !!el.checked : undefined
      });
    }
    return { path: location.pathname + location.search, scrollX: window.scrollX || 0, scrollY: window.scrollY || 0, fields: fields };
  }
  /* A field is found again by its id, then by its name, and only then by where it
     sits, so a page that grew a field in the middle does not shift every answer. */
  function find(el, i, remembered) {
    var tag = el.tagName.toLowerCase();
    var j, f;
    for (j = 0; j < remembered.length; j++) {
      f = remembered[j];
      if (f && f.id && el.id === f.id && f.tag === tag) return f;
    }
    for (j = 0; j < remembered.length; j++) {
      f = remembered[j];
      if (f && !f.id && f.name && el.name === f.name && f.tag === tag) return f;
    }
    var at = remembered[i];
    return at && !at.id && !at.name && at.tag === tag ? at : null;
  }
  function restore(state) {
    if (!state) return;
    try {
      var remembered = state.fields || [];
      var nodes = document.querySelectorAll('input, textarea, select');
      for (var index = 0; index < nodes.length; index++) {
        var el = nodes[index];
        var hit = find(el, index, remembered);
        if (!hit) continue;
        if (hit.type === 'checkbox' || hit.type === 'radio') el.checked = !!hit.checked;
        else if (el.type !== 'file') el.value = hit.value == null ? '' : hit.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      window.scrollTo(state.scrollX || 0, state.scrollY || 0);
    } catch (error) { /* a page that refuses its own state is not the parent's problem */ }
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.source !== 'nostroma-live') return;
    if (data.ask === 'capture') {
      try {
        parent.postMessage({ source: 'nostroma-sandbox', kind: 'state', token: data.token, state: capture() }, '*');
      } catch (error) { /* the pane closed while it was asking */ }
    } else if (data.ask === 'restore') {
      restore(data.state);
      place();
    }
  });
  window.addEventListener('load', place);
  window.addEventListener('popstate', place);
  window.addEventListener('hashchange', place);
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', place);
  else place();
})();`;

const SCRIPT = `<script>${SANDBOX_BRIDGE}</script>`;

/** The page with the bridge in place, ahead of the page's own scripts. */
export function withSandboxConsole(html) {
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + SCRIPT + html.slice(head.index + head[0].length);
  const root = /<html[^>]*>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + SCRIPT + html.slice(root.index + root[0].length);
  /* Before the doctype the page would render in quirks mode, so it goes after. */
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype[0].length) + SCRIPT + html.slice(doctype[0].length);
  return SCRIPT + html;
}
