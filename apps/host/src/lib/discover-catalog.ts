import reaBody from '../assets/skills/reverse-engineer-anything.md?raw';

/** A skill the person can add from the Skills screen. Nothing is installed until they press Add, and the copy is saved off. */
export interface DiscoverSkill {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  requires: string;
  source: string;
  body: string;
}

/** An MCP server the person can add from Settings -> Tools. It is saved off; no program starts until they turn it on. */
export interface DiscoverServer {
  id: string;
  name: string;
  description: string;
  command: string;
  args: string[];
  requires: string;
  source: string;
  /** A setup detail shown under the command, for servers that need a folder or a key after they are added. */
  note?: string;
}

/**
 * Curated, deliberately short. These are starting points, not defaults: both screens save every addition disabled, and the
 * existing managers keep the switches. Add entries here when a skill or server has been checked for this app.
 */
export const DISCOVER_SKILLS: DiscoverSkill[] = [
  {
    id: 'rea',
    name: 'REA',
    description: 'Reverse engineer native, managed, Electron/JavaScript, packaged, firmware and browser targets. Uses the REA tool server for evidence and analysis.',
    triggers: ['reverse engineer', 'decompile', 'analyze a binary', 'rea', 'asar', 'apk'],
    requires: 'REA MCP server (rea-agents)',
    source: 'https://github.com/morluto/rea',
    body: reaBody,
  },
];

export const DISCOVER_SERVERS: DiscoverServer[] = [
  {
    id: 'rea',
    name: 'REA',
    description: 'Runs the REA analysis tools for binaries, packages, apps and firmware.',
    command: 'npx',
    args: ['-y', 'rea-agents@6.4.0'],
    requires: 'Node.js (npx)',
    source: 'https://github.com/morluto/rea',
  },
  {
    id: 'memory',
    name: 'Memory',
    description: 'Keeps a small knowledge graph the assistant can read and update between messages.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
    requires: 'Node.js (npx)',
    source: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential thinking',
    description: 'Lets the assistant work through a problem in explicit, revisable steps.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    requires: 'Node.js (npx)',
    source: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'git',
    name: 'Git',
    description: 'Reads a local Git repository: status, diffs, history and commits.',
    command: 'uvx',
    args: ['mcp-server-git'],
    requires: 'uv (uvx)',
    source: 'https://github.com/modelcontextprotocol/servers',
    note: 'After adding, set --repository to your folder in Edit.',
  },
  {
    id: 'fetch',
    name: 'Fetch',
    description: 'Fetches a web page and turns it into Markdown for the assistant.',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    requires: 'uv (uvx)',
    source: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'time',
    name: 'Time',
    description: 'Converts times between time zones and answers what time it is.',
    command: 'uvx',
    args: ['mcp-server-time'],
    requires: 'uv (uvx)',
    source: 'https://github.com/modelcontextprotocol/servers',
  },
  {
    id: 'filesystem',
    name: 'Filesystem',
    description: 'Reads and writes files under one folder you allow, and nothing outside it.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem'],
    requires: 'Node.js (npx)',
    source: 'https://github.com/modelcontextprotocol/servers',
    note: 'After adding, put the folder it may use in Edit. Without one it opens nowhere.',
  },
  {
    id: 'playwright',
    name: 'Playwright',
    description: 'Drives a real browser: opens a page, clicks, reads it back and takes a screenshot.',
    command: 'npx',
    args: ['-y', '@playwright/mcp'],
    requires: 'Node.js (npx), and Playwright downloads a browser the first time',
    source: 'https://github.com/microsoft/playwright-mcp',
  },
  {
    id: 'context7',
    name: 'Context7',
    description: 'Looks up the current documentation of a library or framework and hands it over.',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp'],
    requires: 'Node.js (npx)',
    source: 'https://github.com/upstash/context7',
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    description: 'Web and news search with Brave’s index, instead of Nostroma’s built-in search.',
    command: 'npx',
    args: ['-y', '@brave/brave-search-mcp-server'],
    requires: 'Node.js (npx) and a Brave Search API key',
    source: 'https://github.com/brave/brave-search-mcp-server',
    note: 'After adding, put BRAVE_API_KEY in Credentials & environment in Edit.',
  },
  {
    id: 'sqlite',
    name: 'SQLite',
    description: 'Reads and queries a SQLite database file, and explains its tables.',
    command: 'uvx',
    args: ['mcp-server-sqlite'],
    requires: 'uv (uvx)',
    source: 'https://github.com/modelcontextprotocol/servers-archived',
    note: 'After adding, set --db-path to your file in Edit.',
  },
  {
    id: 'everything',
    name: 'Everything',
    description: 'The reference server: sample prompts, resources and tools to try the protocol.',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-everything'],
    requires: 'Node.js (npx)',
    source: 'https://github.com/modelcontextprotocol/servers',
  },
];
