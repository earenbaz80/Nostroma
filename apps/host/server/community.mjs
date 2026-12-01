/**
 * Community skills, copied from a GitHub repository into the skills folder the app already reads.
 *
 * The catalog below is the anthropics/skills collection: the reference set that Claude Code and opencode read, Apache-2.0.
 * Anything else is found with GitHub's search and installed from a repository address, so a skill published later needs
 * no app update. A download never runs a program: it writes `SKILL.md` and the files beside it, and that text becomes
 * instructions the model may follow — the same thing a skill written by hand is. Nothing is installed until the person
 * presses Install, and the skills list says where each folder came from.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseRepo } from './github-repo.mjs';

export const COMMUNITY_REPO = 'anthropics/skills';
export const COMMUNITY_SOURCE = `https://github.com/${COMMUNITY_REPO}`;
export const COMMUNITY_LICENSE = 'Apache-2.0';

const SKILLS_DIR = 'skills';

/** Skills worth a person's time: documents, design, and the tooling that builds more skills and MCP servers. */
export const COMMUNITY_SKILLS = [
  { id: 'pdf', name: 'PDF', path: `${SKILLS_DIR}/pdf`, summary: 'Reads, merges, splits, rotates and fills PDF files.' },
  { id: 'docx', name: 'Word documents', path: `${SKILLS_DIR}/docx`, summary: 'Creates and edits .docx files, including tracked changes and comments.' },
  { id: 'xlsx', name: 'Excel workbooks', path: `${SKILLS_DIR}/xlsx`, summary: 'Reads and writes .xlsx workbooks and CSV files, with formulas kept.' },
  { id: 'pptx', name: 'PowerPoint decks', path: `${SKILLS_DIR}/pptx`, summary: 'Builds and edits .pptx decks, including layouts and speaker notes.' },
  { id: 'algorithmic-art', name: 'Algorithmic art', path: `${SKILLS_DIR}/algorithmic-art`, summary: 'Generative art with p5.js, seeded so a picture can be drawn again.' },
  { id: 'canvas-design', name: 'Canvas design', path: `${SKILLS_DIR}/canvas-design`, summary: 'Posters and static art, saved as PNG and PDF.' },
  { id: 'doc-coauthoring', name: 'Document co-authoring', path: `${SKILLS_DIR}/doc-coauthoring`, summary: 'A structured workflow for writing specs, proposals and documentation together.' },
  { id: 'frontend-design', name: 'Frontend design', path: `${SKILLS_DIR}/frontend-design`, summary: 'Direction for typography, layout and colour that does not look templated.' },
  { id: 'mcp-builder', name: 'MCP builder', path: `${SKILLS_DIR}/mcp-builder`, summary: 'How to write an MCP server whose tools a model can actually use.' },
  { id: 'skill-creator', name: 'Skill creator', path: `${SKILLS_DIR}/skill-creator`, summary: 'Writes a new skill, improves an old one, and measures whether it helps.' },
  { id: 'slack-gif-creator', name: 'Slack GIFs', path: `${SKILLS_DIR}/slack-gif-creator`, summary: 'Animated GIFs that fit Slack size and duration limits.' },
  { id: 'theme-factory', name: 'Theme factory', path: `${SKILLS_DIR}/theme-factory`, summary: 'Ten ready themes of colours and fonts for slides, documents and pages.' },
  { id: 'web-artifacts-builder', name: 'Web artifact builder', path: `${SKILLS_DIR}/web-artifacts-builder`, summary: 'Multi-component HTML pages with React, Tailwind and shadcn/ui.' },
  { id: 'webapp-testing', name: 'Web app testing', path: `${SKILLS_DIR}/webapp-testing`, summary: 'Drives a local web app with Playwright, takes screenshots and reads its logs.' },
];

/** A plugin here is what the same word means upstream: a folder of several skills installed as one unit. */
export const COMMUNITY_PLUGINS = [
  {
    id: 'document-skills',
    name: 'Document skills',
    summary: 'Word, Excel, PowerPoint and PDF, installed together.',
    paths: ['xlsx', 'docx', 'pptx', 'pdf'].map(name => `${SKILLS_DIR}/${name}`),
  },
  {
    id: 'example-skills',
    name: 'Example skills',
    summary: 'The twelve example skills: art, design, writing, testing, GIFs and themes.',
    paths: ['algorithmic-art', 'brand-guidelines', 'canvas-design', 'doc-coauthoring', 'frontend-design', 'internal-comms', 'mcp-builder', 'skill-creator', 'slack-gif-creator', 'theme-factory', 'web-artifacts-builder', 'webapp-testing'].map(name => `${SKILLS_DIR}/${name}`),
  },
];

/** What an id from the catalog installs, or null when the id is not one of ours. */
export function communityInstallPlan(id) {
  const skill = COMMUNITY_SKILLS.find(s => s.id === id);
  if (skill) return { repo: COMMUNITY_REPO, paths: [skill.path], name: skill.name };
  const plugin = COMMUNITY_PLUGINS.find(p => p.id === id);
  if (plugin) return { repo: COMMUNITY_REPO, paths: plugin.paths, name: plugin.name };
  return null;
}

const MAX_FILES = 200;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const headers = (token = '') => ({ accept: 'application/vnd.github+json', 'user-agent': 'nostroma', ...(token ? { authorization: `Bearer ${token}` } : {}) });
const timeout = () => AbortSignal.timeout(20000);

async function getJson(url, fetchImpl, token) {
  const res = await fetchImpl(url, { headers: headers(token), signal: timeout() });
  if (res.status === 404) throw new Error('That repository or folder is not there. Check the address and the folder name.');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is asking to wait. Its free search is limited to ten requests a minute; try again shortly.');
  if (!res.ok) throw new Error(`GitHub answered ${res.status}. Try again in a moment.`);
  return res.json();
}

/** A path relative to the repository root, refused when it could walk out of the folder it is written to. */
function relativePath(value) {
  const parts = String(value).split('/');
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..')) throw new Error('That folder name cannot be used: it would write outside the skills folder.');
  return parts;
}

/** The folder name a skill is saved under, taken from the last part of its path. */
export function communitySkillName(path) {
  return relativePath(path).at(-1);
}

/**
 * The files of one folder in a repository, as `{ path, data }`, where `path` stays relative to that folder.
 * Public repositories need no account; a saved GitHub token is used when there is one, for the higher limits.
 */
export async function fetchSkillFolder({ repo, path, fetchImpl = fetch, token = '' }) {
  const parsed = parseRepo(repo);
  if (!parsed) throw new Error('Write the repository as owner/name, or as a github.com address.');
  const folder = relativePath(path).join('/');
  const target = `https://api.github.com/repos/${parsed.owner}/${parsed.name}`;
  const info = await getJson(target, fetchImpl, token);
  const branch = String(info.default_branch ?? 'main');
  const tree = await getJson(`${target}/git/trees/${encodeURIComponent(branch)}?recursive=1`, fetchImpl, token);
  const prefix = `${folder}/`;
  const entries = (tree.tree ?? []).filter(entry => entry.type === 'blob' && entry.path.startsWith(prefix));
  if (!entries.some(entry => entry.path === `${prefix}SKILL.md`)) throw new Error(`That folder has no SKILL.md, so there is nothing for the model to read.`);
  if (entries.length > MAX_FILES) throw new Error(`That skill has ${entries.length} files. A skill is a folder of instructions; ${MAX_FILES} files is the limit.`);
  const files = [];
  let total = 0;
  for (const entry of entries) {
    const relative = entry.path.slice(prefix.length);
    filePathParts(relative);
    const res = await fetchImpl(`https://raw.githubusercontent.com/${parsed.owner}/${parsed.name}/${encodeURIComponent(branch)}/${entry.path.split('/').map(encodeURIComponent).join('/')}`, { headers: headers(token), signal: timeout() });
    if (!res.ok) throw new Error(`One file of that skill could not be read (${res.status}).`);
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_FILE_BYTES) throw new Error('One file of that skill is larger than 2 MB.');
    total += data.length;
    if (total > MAX_TOTAL_BYTES) throw new Error('That skill is larger than 8 MB in total.');
    files.push({ path: relative, data });
  }
  return { files, branch, repo: `${parsed.owner}/${parsed.name}`, folder: communitySkillName(folder) };
}

/** The same rule as relativePath, for a file inside the folder rather than the folder itself. */
function filePathParts(value) {
  const parts = String(value).split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('That skill has a file path that cannot be written safely.');
  return parts;
}

/**
 * Writes the downloaded folder under `destination`, which is the app's own skills folder: the next scan lists it and the
 * agent reads it like any other skill. An existing folder of the same name is never overwritten.
 */
export function writeCommunitySkill({ files, destination, folder }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(folder)) throw new Error('That folder name cannot be used as a skill name.');
  const target = join(destination, folder);
  if (existsSync(target)) throw new Error(`A skill called "${folder}" is already in the skills folder. Remove it first, or install the repository's copy under another name by renaming its folder.`);
  mkdirSync(destination, { recursive: true });
  for (const file of files) {
    const out = join(target, ...filePathParts(file.path));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, file.data);
  }
  return folder;
}

/** Every folder in a repository whose root holds a SKILL.md, at most three levels down. A repository of skills is
 *  installed folder by folder this way, which is what a plugin is upstream. */
export async function findSkillFolders({ repo, fetchImpl = fetch, token = '' }) {
  const parsed = parseRepo(repo);
  if (!parsed) throw new Error('Write the repository as owner/name, or as a github.com address.');
  const target = `https://api.github.com/repos/${parsed.owner}/${parsed.name}`;
  const info = await getJson(target, fetchImpl, token);
  const branch = String(info.default_branch ?? 'main');
  const tree = await getJson(`${target}/git/trees/${encodeURIComponent(branch)}?recursive=1`, fetchImpl, token);
  const folders = new Set();
  for (const entry of tree.tree ?? []) {
    if (entry.type !== 'blob' || !entry.path.endsWith('/SKILL.md')) continue;
    const folder = entry.path.slice(0, -'/SKILL.md'.length);
    if (folder.split('/').length <= 3) folders.add(folder);
  }
  return [...folders].sort();
}

/** Download and write in one step, for one folder. */
export async function installCommunitySkill({ repo, path, destination, fetchImpl = fetch, token = '' }) {
  const downloaded = await fetchSkillFolder({ repo, path, fetchImpl, token });
  return { installed: writeCommunitySkill({ files: downloaded.files, destination, folder: downloaded.folder }), files: downloaded.files.length, repo: downloaded.repo, branch: downloaded.branch };
}

/** Repositories that publish skills, most starred first. GitHub's own search, no account needed. */
export async function searchSkillRepos({ query = '', fetchImpl = fetch, token = '' }) {
  const words = String(query).trim().replace(/\s+/g, ' ').slice(0, 80);
  const q = encodeURIComponent(words ? `${words} topic:claude-skills` : 'topic:claude-skills');
  const data = await getJson(`https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=12`, fetchImpl, token);
  return (data.items ?? []).map(item => ({
    repo: String(item.full_name ?? ''),
    name: String(item.name ?? ''),
    summary: String(item.description ?? '').slice(0, 240),
    stars: Number(item.stargazers_count ?? 0),
    url: String(item.html_url ?? ''),
  })).filter(item => /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(item.repo));
}
