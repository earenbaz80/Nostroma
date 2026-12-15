# Your own tools and MCP servers

The assistant can use what you teach it in Settings → Tools: instructions to follow, a command to run, or an MCP
server to connect. A tool server is a separate program or web service that gives it tools; nothing runs until you
turn it on, and in Manual mode every change asks first.

## A short list we checked

Settings → Tools opens with a few servers this project checked (13 on 2026-12-01). Add one and it is saved off:
turn it on, and enable Tools in a chat.

## Add a server from mcpservers.org

The site keeps a much larger directory: 25,724 servers, 1,208 of them official, on 2026-12-01. Instead of copying
that list here, the screen reads the page of the server you pick:

1. Open the server's page on `https://mcpservers.org/` and copy its address (for example
   `https://mcpservers.org/servers/playwright-mcp-server`).
2. Paste it under **mcpservers.org** in Settings → Tools and press **Add**.
3. The editor opens with the page's name, its one-line description and the config the page shows: the program and
   its arguments, or the address of a remote server. Read them, change what you need, and press **Add to settings**.

Nothing is made up: a page that names no config fills in only the name and description, and the editor asks for the
program. Nothing is run when you press Add: the tool is saved off, and stays off until you turn it on.

> **Measured on:** `https://mcpservers.org` on 2026-12-01, with `apps/host/server/mcp-directory.mjs`.
> `https://mcpservers.org/servers/playwright-mcp-server` fills in `npx` + `@playwright/mcp@latest`, and
> `https://mcpservers.org/servers/devin/deepwiki` fills in `https://mcp.deepwiki.com/mcp`.

### Why the host reads the site's search API

The site's pages answer a browser and stop a plain request with a Cloudflare check, so the host does not fetch the
page. It asks the site's own search API instead (`https://mcpservers.org/.well-known/search?q=`, which answers
Markdown), by the page's path. The site indexes a page in several parts, and for an English page the config came in
the part it indexed from another language, so every part that carries that path is read; the name and the
description come from the English page. Only an address under `/servers/` is read, in any language; nothing else is
fetched.

## For a developer

- The reader is `apps/host/server/mcp-directory.mjs` (`pageAddress()`, `read()`, `lookup()`), served as
  `GET /api/mcp/directory?url=…` in `apps/host/server/index.mjs`.
- Its tests are `apps/host/tests/mcp-directory.test.mjs` (`node --test tests/mcp-directory.test.mjs` in `apps/host`).
- The screen is `apps/host/src/components/SettingsTools.tsx`: the checked list is `src/lib/discover-catalog.ts`.
