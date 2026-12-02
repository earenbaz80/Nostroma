/**
 * Reads a server's page on mcpservers.org, so Settings -> Tools can add a server from the directory the site keeps
 * (25,724 servers, 1,208 of them official on 2026-12-01) without this repository copying its list.
 *
 * The site answers to plain requests through its own search API (`/.well-known/search?q=`), and its pages answer
 * only a browser (a Cloudflare check), so the page is read through that API, by its path, and never fetched
 * directly. From the page the reader takes its name (its first heading), its one-line description (the front
 * matter), and the `mcpServers` config the page shows: the command and its arguments for a program, or the
 * address of a remote server. A page that names no config keeps none: nothing is made up, and the editor asks for
 * the program. Nothing here runs a server: the screen opens the editor with these values, and the person saves.
 */
const SITE = 'https://mcpservers.org';
const PAGE = /^https:\/\/mcpservers\.org\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?servers\/(.+)$/;

/** The English page a person pasted, from the address they copied: a localised page keeps its own path. */
export function pageAddress(value) {
  const match = PAGE.exec(String(value ?? '').trim());
  return match ? { page: `${SITE}/servers/${match[1]}`, path: match[1] } : null;
}


/** The body of a hit: its front matter, when it has one, is not part of the page. */
function bodyOf(text) {
  const open = text.indexOf('---');
  return open < 0 ? text : text.slice(text.indexOf('---', open + 3) + 3);
}

/** Every hit of the site's answer for that page, in any language it indexed it: the site splits a page in parts,
 *  and the config of an English page fell in the part it indexed from another language. The values are code, the
 *  same in every language; the prose is taken from the English part when there is one. */
function sections(markdown, path) {
  const lines = markdown.split('\n');
  const head = /^## (https:\/\/mcpservers\.org\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?servers\/)(.+) \(/;
  const parts = [];
  for (let at = 0; at < lines.length; at++) {
    const match = head.exec(lines[at]);
    if (!match || match[2] !== path)
      continue;
    let end = at + 1;
    while (end < lines.length && !lines[end].startsWith('## http'))
      end++;
    parts.push({ page: `${match[1]}${match[2]}`, text: lines.slice(at + 1, end).join('\n') });
    at = end - 1;
  }
  return parts;
}

/** The page's front matter (`description: ...`) as a flat map. */
function frontMatter(text) {
  const at = text.indexOf('---');
  const end = at < 0 ? -1 : text.indexOf('---', at + 3);
  if (at < 0 || end < 0)
    return {};
  const fields = {};
  for (const line of text.slice(at + 3, end).split('\n')) {
    const colon = line.indexOf(':');
    if (colon > 0)
      fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return fields;
}

/** The first `mcpServers` block on the page: the one server it names, with a program or an address. */
function config(text) {
  for (const match of text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)) {
    if (!/"mcpServers"/.test(match[1]))
      continue;
    try {
      const servers = JSON.parse(match[1]).mcpServers ?? {};
      const server = Object.values(servers).find(s => s && (typeof s.command === 'string' || typeof s.url === 'string'));
      if (server)
        return server;
    }
    catch {
      // A block that is not JSON (a command line, half a config) is not the config: the next block is read.
    }
  }
  return null;
}

/** What the editor fills in: the page, its name and description, and its config when the page names one. */
export function read(markdown, page) {
  const path = page.slice(page.indexOf('/servers/') + '/servers/'.length);
  const parts = sections(markdown, path);
  if (!parts.length)
    return null;
  const english = parts.filter(part => part.page === page);
  const prose = english.length ? english : parts;
  const fields = frontMatter(prose[0].text);
  const body = prose.map(part => bodyOf(part.text)).join('\n');
  const title = /^# (.+)$/m.exec(body)?.[1]?.trim() ?? '';
  const description = (fields.description ?? '').trim();
  const server = config(parts.map(part => bodyOf(part.text)).join('\n'));
  return {
    page,
    name: title || description.split('.')[0] || page.split('/').pop(),
    description,
    command: typeof server?.command === 'string' ? server.command : '',
    args: Array.isArray(server?.args) ? server.args.filter(arg => typeof arg === 'string') : [],
    address: typeof server?.url === 'string' ? server.url : '',
  };
}

/** Asks the site's search API for its page, and answers what the editor fills in. */
export async function lookup(value, fetchImpl = fetch) {
  const found = pageAddress(value);
  if (!found)
    throw new Error('Paste a server page from mcpservers.org, such as https://mcpservers.org/servers/playwright-mcp-server.');
  const response = await fetchImpl(`${SITE}/.well-known/search?q=${encodeURIComponent(found.path)}`, {
    headers: { accept: 'text/markdown', 'user-agent': 'Nostroma (tool servers; +https://github.com/earenbaz80/nostroma)' },
  });
  if (!response.ok)
    throw new Error(`mcpservers.org answered ${response.status}.`);
  const server = read(await response.text(), found.page);
  if (!server)
    throw new Error('That page was not found on mcpservers.org.');
  return server;
}
