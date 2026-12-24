/**
 * Text for the words of a plan in the interface languages. The host and Control keep their testable English
 * sentences and structured fields (server/native-eviction.mjs, tools/nostroma_mcp.py); rebuilding the words here
 * from the plan's locale templates leaves the plan and its behaviour unchanged. English and unknown languages
 * keep the host sentences.
 */
import { trIn } from './i18n';

export type EvictionModel = {
  label?: string;
  gb?: number | null;
  seconds?: number | null;
  why?: string;
};

export type EvictionInfo = {
  question?: string;
  models?: EvictionModel[];
};

export type RefusalInfo = {
  refusal?: string;
  labels?: string[];
};

export type OlderModel = {
  model?: string;
  gb?: number | null;
};

export type PlanInfo = {
  model?: string;
  disk_short?: string | null;
  disk_needed_gb?: number | null;
  disk_free_gb?: number | null;
  data_folder?: string | null;
  takes?: string | null;
  older_models?: OlderModel[] | null;
  frees_gb?: number | null;
  space_warning?: string | null;
};

const translatedLanguages = new Set(['zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']);
const translatedLanguage = (language: string) => translatedLanguages.has(language);

/** Join names or clauses the way the language's catalogue says: "a, b and c", "a, b y c", "a、b、c". */
function joinList(language: string, items: string[]): string {
  if (items.length < 2) return String(items[0] ?? '');
  if (items.length === 2) return trIn(language, '{0} and {1}', [items[0], items[1]]);
  const head = items.slice(0, -2);
  const last = trIn(language, '{0} and {1}', [items.at(-2), items.at(-1)]);
  return head[0] + head.slice(1).map(item => trIn(language, ', {0}', [item])).join('') + trIn(language, ', {0}', [last]);
}

/** "about 30 seconds", "about a minute", "about 4 minutes" in the plan's language; null when there is no figure. */
function durationIn(language: string, seconds: number): string | null {
  const value = Math.round(Number(seconds));
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value < 45) return value === 1 ? trIn(language, 'about 1 second') : trIn(language, 'about {0} seconds', [value]);
  const minutes = Math.max(1, Math.round(value / 60));
  return minutes === 1 ? trIn(language, 'about a minute') : trIn(language, 'about {0} minutes', [minutes]);
}

/** "unos 30 segundos", "alrededor de un minuto", "unos 4 minutos"; null when there is no figure. */
export function durationEs(seconds: number): string | null {
  const value = Math.round(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value < 45) return value === 1 ? '1 segundo' : `unos ${value} segundos`;
  const minutes = Math.max(1, Math.round(value / 60));
  return minutes === 1 ? 'alrededor de un minuto' : `unos ${minutes} minutos`;
}

export function evictionQuestionText(eviction: EvictionInfo | null | undefined, language: string): string {
  const fallback = eviction?.question ?? '';
  if (!translatedLanguage(language) || !fallback) return fallback;
  const list = (eviction?.models ?? []).filter((model): model is EvictionModel & { label: string } => !!model?.label);
  if (!list.length) return fallback;
  const many = list.length > 1;
  const gb = list.reduce((total, model) => total + (Number(model.gb) > 0 ? Number(model.gb) : 0), 0);
  const seconds = Math.max(0, ...list.map(model => Number(model.seconds)).filter(Number.isFinite));
  const freed = gb > 0 ? trIn(language, '{0} GB of memory', [gb.toFixed(1)]) : trIn(language, many ? 'their memory' : 'its memory');
  const duration = durationIn(language, seconds);
  const reason = (model: EvictionModel) => model.why === 'memory' || model.why === 'files' || model.why === 'again' ? model.why : 'memory';
  const named = (kind: string) => list.filter(model => reason(model) === kind).map(model => model.label);
  const again = named('again'), files = named('files'), memory = named('memory');
  const clauses: string[] = [];
  if (again.length) clauses.push(trIn(language, 'replaces the engine of {0}', [joinList(language, again)]));
  if (files.length) clauses.push(trIn(language, files.length > 1 ? 'rewrites a file {0} have open' : 'rewrites a file {0} has open', [joinList(language, files)]));
  if (memory.length) clauses.push(trIn(language, 'needs the memory of {0}', [joinList(language, memory)]));
  const template = many
    ? (duration
      ? 'Preparing this model {0}. Stopping them frees {1}, and loading them again takes {2}. Continue?'
      : 'Preparing this model {0}. Stopping them frees {1}. Continue?')
    : (duration
      ? 'Preparing this model {0}. Stopping it frees {1}, and loading it again takes {2}. Continue?'
      : 'Preparing this model {0}. Stopping it frees {1}. Continue?');
  const slots = duration ? [joinList(language, clauses), freed, duration] : [joinList(language, clauses), freed];
  return trIn(language, template, slots);
}

export function planSpaceWarningText(plan: PlanInfo | null | undefined, language: string): string {
  const fallback = plan?.space_warning ?? '';
  if (!translatedLanguage(language) || !fallback) return fallback;
  const all = plan?.older_models ?? [];
  const older = all.filter((model): model is OlderModel & { gb: number } => !!model && typeof model.gb === 'number' && Number.isFinite(model.gb));
  if (!older.length || older.length !== all.length) return fallback;
  const sum = older.reduce((total, model) => total + model.gb, 0);
  if (older.length === 1) {
    return trIn(language, 'Another downloaded model uses {0} GB. Deleting it in Manage models frees that space.', [older[0].gb.toFixed(1)]);
  }
  if (typeof plan?.frees_gb !== 'number' || !Number.isFinite(plan.frees_gb)) return fallback;
  return trIn(language, 'The other {1} downloaded models use {0} GB in total. Deleting them all in Manage models frees at least {2} GB.',
    [sum.toFixed(1), older.length, plan.frees_gb.toFixed(1)]);
}

const takesEnglish = 'about 20-90 minutes, mostly the download; the PC stays usable';

export function planTakesText(plan: PlanInfo | null | undefined, language: string): string {
  const fallback = plan?.takes ?? '';
  return translatedLanguage(language) && fallback === takesEnglish ? trIn(language, takesEnglish) : fallback;
}

export function planDiskShortText(plan: PlanInfo | null | undefined, language: string): string {
  const fallback = plan?.disk_short ?? '';
  if (!translatedLanguage(language) || !fallback) return fallback;
  const need = plan?.disk_needed_gb, free = plan?.disk_free_gb, model = plan?.model ?? '', folder = plan?.data_folder ?? '';
  if (!model || !folder || typeof need !== 'number' || !Number.isFinite(need) || typeof free !== 'number' || !Number.isFinite(free)) return fallback;
  return trIn(language, 'Not enough free disk space for {0}: about {1} GB needed in {2} and {3} GB free; free some space or choose another data folder on a bigger drive (for example, D:\\Nostroma-data)',
    [model, Math.round(need), folder, Math.round(free)]);
}

export function keptRefusalText(eviction: RefusalInfo | null | undefined, language: string): string {
  const fallback = eviction?.refusal ?? '';
  if (!translatedLanguage(language) || !fallback) return fallback;
  const labels = (eviction?.labels ?? []).filter((label): label is string => typeof label === 'string' && !!label);
  if (!labels.length) return fallback;
  const template = labels.length > 1
    ? '{0} are set to stay in memory, so preparing files did not stop them. Unload them in Models, or set “{1}” above zero, then try again.'
    : '{0} is set to stay in memory, so preparing files did not stop it. Unload it in Models, or set “{1}” above zero, then try again.';
  return trIn(language, template, [joinList(language, labels), trIn(language, 'Unload after idle seconds')]);
}
