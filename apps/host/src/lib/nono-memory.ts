/**
 * Nono's local project memory: what this browser remembers about a project
 * between visits — the last failure and its cause, the decisions the person
 * made, the files touched most and the model used last.
 *
 * Everything here is local: one localStorage entry, opt-in, with no request and
 * no telemetry. The memory can be forgotten one project at a time or all at once
 * from Nono settings, and Reset Nono clears it too. When a failure is still
 * pending — no reply has finished cleanly after it — Nono offers one notice the
 * next time the project is opened.
 */

export type MemoryFailure = { at: number; summary: string; cause?: string };
export type MemoryDecision = { at: number; text: string };
export type MemoryHotFile = { path: string; count: number; at: number };

export type ProjectMemory = {
  id: string;
  name: string;
  path?: string;
  model?: string;
  lastFailure?: MemoryFailure;
  /* The last reply that finished without a failure; a failure at or before it is settled. */
  settledAt?: number;
  decisions: MemoryDecision[];
  hotFiles: MemoryHotFile[];
  updatedAt: number;
};

export type MemoryBook = { projects: Record<string, ProjectMemory> };

/* What one read of the chats says about the project right now. */
export type MemorySnapshot = {
  model?: string;
  lastFailure?: MemoryFailure;
  lastSuccessAt?: number;
  decisions: MemoryDecision[];
  hotFiles: MemoryHotFile[];
};

/* One pending notice: the key names the project and the failure it is about. */
export type MemoryNotice = { key: string; summary: string; cause?: string };

type MemoryStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

export const MEMORY_KEY = 'nostroma.nono.memory.v1';
/** The event the settings dialog sends after forgetting a project or the whole memory. */
export const NONO_MEMORY = 'nostroma:nono:memory';
export const MEMORY_MAX_PROJECTS = 20;
export const MEMORY_MAX_DECISIONS = 5;
export const MEMORY_MAX_HOT = 5;
export const MEMORY_HOT_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const SUMMARY_MAX = 160;
const CAUSE_MAX = 200;
const PATH_MAX = 160;
const TEXT_MAX = 200;
const NAME_MAX = 120;

const short = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();

type MemoryTool = {
  name?: string;
  scope?: string;
  target?: string;
  state?: string;
  result?: string;
  proposal?: { kind?: string; name?: string; text?: string };
  proposalState?: string;
};

type MemoryMessage = {
  role?: string;
  at?: string;
  streaming?: boolean;
  error?: string;
  errorDetail?: string;
  model?: string;
  deliverables?: { path?: string }[];
  tools?: MemoryTool[];
};

export type MemorySession = { workspace?: string; messages?: MemoryMessage[] };
export type MemoryWorkspace = { id: string; name?: string; path?: string; aliases?: string[] };

const defaultStore = (): MemoryStore => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

/**
 * What the project's chats say about it now, or null for a chat with no folder.
 * Only finished replies count: one still streaming is not a failure yet and has
 * no settled files. A failure is a reply with an engine error or a step that
 * errored; a reply that finished without either settles every failure before
 * it. Decisions are what the app records the person choosing: a saved or
 * dismissed follow-up suggestion, and a refused step. Hot files are the paths
 * the replies changed or read in the last 14 days, most touched first.
 */
export function memorySnapshot(
  sessions: MemorySession[] | undefined | null,
  workspace: Pick<MemoryWorkspace, 'path' | 'aliases'> | null | undefined,
  now: number = Date.now(),
): MemorySnapshot | null {
  const path = workspace?.path;
  if (!path) return null;
  const aliases = Array.isArray(workspace?.aliases) ? workspace!.aliases! : [];
  const mine = (sessions ?? []).filter((session) => typeof session?.workspace === 'string'
    && (session.workspace === path || aliases.includes(session.workspace)));
  const windowStart = now - MEMORY_HOT_DAYS * DAY_MS;

  let model: string | undefined;
  let modelAt = -1;
  let lastFailure: MemoryFailure | undefined;
  let lastSuccessAt: number | undefined;
  const decisions: MemoryDecision[] = [];
  const decisionSeen = new Set<string>();
  const hot = new Map<string, MemoryHotFile>();

  for (const session of mine) {
    for (const message of session.messages ?? []) {
      if (!message || message.role !== 'assistant') continue;
      const parsed = Date.parse(message.at ?? '');
      const at = Number.isFinite(parsed) ? parsed : now;
      const tools = Array.isArray(message.tools) ? message.tools : [];
      if (message.streaming) continue;

      if (at > modelAt && typeof message.model === 'string' && message.model.trim()) {
        modelAt = at;
        model = short(message.model, NAME_MAX);
      }
      const failedTool = tools.find((tool) => tool && tool.state === 'error');
      if (message.error || failedTool) {
        const summary = short(message.error, SUMMARY_MAX)
          || short(`The step ${failedTool?.name || 'tool'} failed${failedTool?.target ? `: ${failedTool.target}` : ''}`, SUMMARY_MAX);
        const cause = short(message.errorDetail, CAUSE_MAX) || short(failedTool?.result, CAUSE_MAX);
        if (summary && (!lastFailure || at >= lastFailure.at)) {
          lastFailure = { at, summary, ...(cause ? { cause } : {}) };
        }
      } else if (lastSuccessAt === undefined || at > lastSuccessAt) {
        lastSuccessAt = at;
      }

      for (const tool of tools) {
        if (!tool) continue;
        let text = '';
        if (tool.proposal && (tool.proposalState === 'saved' || tool.proposalState === 'dismissed')) {
          const skill = tool.proposal.kind === 'skill' ? short(tool.proposal.name, NAME_MAX) : '';
          text = tool.proposalState === 'saved'
            ? (skill ? `Saved the skill ${skill}` : 'Saved a memory')
            : (skill ? `Dismissed the skill ${skill}` : 'Dismissed a memory suggestion');
        } else if (tool.state === 'denied') {
          const name = short(tool.name, NAME_MAX) || 'step';
          text = `Refused ${name}${tool.target ? `: ${tool.target}` : ''}`;
        }
        const cut = short(text, TEXT_MAX);
        const key = `${at}|${cut}`;
        if (!cut || decisionSeen.has(key)) continue;
        decisionSeen.add(key);
        decisions.push({ at, text: cut });
      }

      if (Number.isFinite(parsed) && parsed >= windowStart && parsed <= now + 60_000) {
        const touch = (raw: unknown) => {
          const file = short(raw, PATH_MAX);
          if (!file || /^[a-z][a-z0-9+.-]*:\/\//i.test(file)) return; // a link is not a file
          const found = hot.get(file);
          if (found) { found.count += 1; if (at > found.at) found.at = at; }
          else hot.set(file, { path: file, count: 1, at });
        };
        for (const item of message.deliverables ?? []) touch(item?.path);
        for (const tool of tools) {
          if (!tool || (tool.scope !== 'read' && tool.scope !== 'write')) continue;
          if (tool.state !== 'done' && tool.state !== 'running' && tool.state !== 'approved') continue;
          touch(tool.target);
        }
      }
    }
  }

  return {
    ...(model ? { model } : {}),
    ...(lastFailure ? { lastFailure } : {}),
    ...(lastSuccessAt !== undefined ? { lastSuccessAt } : {}),
    decisions: decisions.sort((a, b) => a.at - b.at).slice(-MEMORY_MAX_DECISIONS),
    hotFiles: [...hot.values()]
      .sort((a, b) => b.count - a.count || b.at - a.at || a.path.localeCompare(b.path))
      .slice(0, MEMORY_MAX_HOT),
  };
}

const finiteAt = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

function readFailure(value: unknown): MemoryFailure | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!finiteAt(raw.at)) return null;
  const summary = short(raw.summary, SUMMARY_MAX);
  if (!summary) return null;
  const cause = short(raw.cause, CAUSE_MAX);
  return { at: raw.at, summary, ...(cause ? { cause } : {}) };
}

function readDecisions(value: unknown): MemoryDecision[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one): MemoryDecision[] => {
    if (!one || typeof one !== 'object') return [];
    const raw = one as Record<string, unknown>;
    const text = short(raw.text, TEXT_MAX);
    return finiteAt(raw.at) && text ? [{ at: raw.at, text }] : [];
  }).slice(-MEMORY_MAX_DECISIONS);
}

function readHotFiles(value: unknown): MemoryHotFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one): MemoryHotFile[] => {
    if (!one || typeof one !== 'object') return [];
    const raw = one as Record<string, unknown>;
    const path = short(raw.path, PATH_MAX);
    const count = Number.isFinite(raw.count) && (raw.count as number) > 0 ? Math.floor(raw.count as number) : 0;
    return path && count && finiteAt(raw.at) ? [{ path, count, at: raw.at }] : [];
  }).slice(0, MEMORY_MAX_HOT);
}

/** The memory saved in this browser, and nothing else: a hand-edited blob keeps only real fields. */
export function readMemory(store: MemoryStore = defaultStore()): MemoryBook {
  try {
    const value = JSON.parse(store?.getItem(MEMORY_KEY) ?? 'null');
    const rawProjects = value && typeof value === 'object' && value.projects && typeof value.projects === 'object'
      ? value.projects as Record<string, unknown>
      : null;
    if (!rawProjects) return { projects: {} };
    const projects: Record<string, ProjectMemory> = {};
    for (const [id, item] of Object.entries(rawProjects)) {
      const key = short(id, NAME_MAX);
      if (!key || !item || typeof item !== 'object') continue;
      const raw = item as Record<string, unknown>;
      const model = short(raw.model, NAME_MAX);
      const path = short(raw.path, PATH_MAX);
      const lastFailure = readFailure(raw.lastFailure);
      projects[key] = {
        id: key,
        name: short(raw.name, NAME_MAX) || key,
        ...(path ? { path } : {}),
        ...(model ? { model } : {}),
        ...(lastFailure ? { lastFailure } : {}),
        ...(finiteAt(raw.settledAt) ? { settledAt: raw.settledAt } : {}),
        decisions: readDecisions(raw.decisions),
        hotFiles: readHotFiles(raw.hotFiles),
        updatedAt: finiteAt(raw.updatedAt) ? raw.updatedAt : 0,
      };
    }
    return { projects };
  } catch { /* Private mode, or a value edited by hand. */ }
  return { projects: {} };
}

/** Save the book, newest first and capped, and return exactly what was written. */
function saveMemory(book: MemoryBook, store: MemoryStore): MemoryBook {
  const kept = Object.values(book.projects)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MEMORY_MAX_PROJECTS);
  const capped: MemoryBook = { projects: Object.fromEntries(kept.map((project) => [project.id, project])) };
  try { store?.setItem(MEMORY_KEY, JSON.stringify(capped)); } catch { /* Private mode: it still holds in this window. */ }
  return capped;
}

/**
 * Fold one snapshot into the project's memory. The newest failure wins and an
 * older one stays; decisions are added without duplicates and capped; the hot
 * files are the window's own list; a successful reply after a failure marks it
 * settled. The caller records only while the person keeps the switch on.
 */
export function recordProjectMemory(
  input: { workspace: MemoryWorkspace; snapshot: MemorySnapshot },
  store: MemoryStore = defaultStore(),
  now: number = Date.now(),
): MemoryBook {
  const { workspace, snapshot } = input;
  const id = short(workspace.id, NAME_MAX);
  const book = readMemory(store);
  if (!id) return book;
  const previous = book.projects[id];
  const lastFailure = !previous?.lastFailure ? snapshot.lastFailure
    : !snapshot.lastFailure ? previous.lastFailure
      : snapshot.lastFailure.at >= previous.lastFailure.at ? snapshot.lastFailure : previous.lastFailure;
  const settledAt = Math.max(previous?.settledAt ?? 0, snapshot.lastSuccessAt ?? 0) || undefined;
  const merged = new Map<string, MemoryDecision>();
  for (const one of [...(previous?.decisions ?? []), ...snapshot.decisions]) merged.set(`${one.at}|${one.text}`, one);
  const decisions = [...merged.values()].sort((a, b) => a.at - b.at).slice(-MEMORY_MAX_DECISIONS);
  const path = short(workspace.path ?? previous?.path, PATH_MAX);
  const model = snapshot.model ?? previous?.model;
  const project: ProjectMemory = {
    id,
    name: short(workspace.name, NAME_MAX) || previous?.name || id,
    ...(path ? { path } : {}),
    ...(model ? { model } : {}),
    ...(lastFailure ? { lastFailure } : {}),
    ...(settledAt ? { settledAt } : {}),
    decisions,
    hotFiles: snapshot.hotFiles.slice(0, MEMORY_MAX_HOT),
    updatedAt: now,
  };
  return saveMemory({ projects: { ...book.projects, [id]: project } }, store);
}

/** Forget one project: the Forget button beside it. */
export function forgetProject(id: string, store: MemoryStore = defaultStore()): MemoryBook {
  const book = readMemory(store);
  if (!(id in book.projects)) return book;
  const projects = { ...book.projects };
  delete projects[id];
  return saveMemory({ projects }, store);
}

/** Forget every project: Forget all, and Reset Nono. */
export function clearMemory(store: MemoryStore = defaultStore()): void {
  try { store?.removeItem(MEMORY_KEY); } catch { /* Private mode: nothing was kept. */ }
}

/**
 * The one notice a pending failure earns, or null. A failure is pending while no
 * reply has finished cleanly after it, so a failure that was fixed does not come
 * back. The key names the project and the failure, so the same pending failure is
 * said once and a newer one earns its own notice.
 */
export function pendingMemory(project: ProjectMemory | undefined | null): MemoryNotice | null {
  const failure = project?.lastFailure;
  if (!project || !failure || !failure.summary) return null;
  if (project.settledAt !== undefined && project.settledAt >= failure.at) return null;
  return { key: `${project.id}:${failure.at}`, summary: failure.summary, ...(failure.cause ? { cause: failure.cause } : {}) };
}
