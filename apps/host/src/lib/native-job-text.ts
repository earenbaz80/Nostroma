/**
 * Spanish text for the words of Prepare and Load jobs. The host keeps its English sentences and structured fields
 * (server/native-control.mjs, server/native-eviction.mjs, server/native-resources.mjs, server/native-parallel.mjs);
 * rebuilding the words here leaves the jobs and their behaviour unchanged while the Spanish page reads naturally.
 * Other languages keep the host sentences.
 */
import { trIn } from './i18n';
import { durationEs, keptRefusalText, planDiskShortText, type EvictionModel, type PlanInfo } from './native-plan-text';

export type JobEviction = {
  phase: 'stopping' | 'stopped';
  costs: EvictionModel[];
};

export type JobErrorInfo =
  | { kind: 'kept-refusal'; labels: string[] }
  | { kind: 'disk-short'; plan: PlanInfo };

export type LoadRetryInfo =
  | { kind: 'expert-cache'; reserve?: { next: number; was: number }; context?: { next: number; was: number }; droppedParallel?: boolean }
  | { kind: 'pinned-memory'; gib: number; droppedParallel?: boolean }
  | { kind: 'resident-budget'; ranOut: boolean; next: number; droppedParallel?: boolean }
  | { kind: 'low-memory'; ranOut: boolean; budget: number; droppedParallel?: boolean }
  | { kind: 'parallel-fallback'; droppedParallel?: boolean };

export type LoadParallelInfo =
  | { kind: 'dflash2' }
  | { kind: 'slots'; slots: number }
  | { kind: 'one' }
  | { kind: 'parallel-fallback' };

export type LoadInfo = {
  kind: 'load';
  status: 'already-ready' | 'ready' | 'retrying';
  label: string;
  retry?: LoadRetryInfo;
  parallel?: LoadParallelInfo;
  pictures?: string;
};

type JobTextInfo = {
  state?: string;
  summary?: string;
  summaryParts?: string[];
  error?: string | null;
  eviction?: JobEviction | null;
  summaryEvictionPart?: number;
  errorInfo?: JobErrorInfo | null;
  loadInfo?: LoadInfo | null;
};

function stopReasonEs(why: string | undefined): string {
  if (why === 'again') return ' para sustituir su motor';
  if (why === 'files') return ' para reemplazar un archivo que tiene abierto';
  return ' para hacer sitio';
}

function stopSentenceEs(cost: EvictionModel, phase: 'stopping' | 'stopped'): string {
  const label = typeof cost?.label === 'string' ? cost.label : '';
  if (!label) return '';
  const gbValue = Number(cost.gb);
  const gb = Number.isFinite(gbValue) && gbValue > 0 ? gbValue.toFixed(1) : null;
  const seconds = Number(cost.seconds);
  const duration = Number.isFinite(seconds) ? durationEs(seconds) : null;
  const time = duration ? `Volver a cargarlo tarda ${duration}.` : 'Se vuelve a cargar cuando lo inicies.';
  if (phase === 'stopping') {
    const release = gb ? `liberando ${gb} GB de memoria` : 'liberando su memoria';
    return `Deteniendo ${label}${stopReasonEs(cost.why)} y ${release}. ${time}`;
  }
  const freed = gb ? `se liberaron ${gb} GB de memoria` : 'se liberó su memoria';
  return `Se detuvo ${label}${stopReasonEs(cost.why)} y ${freed}. ${time}`;
}

const DFLASH2_EN = 'DFlash2 answers one request at a time, so Nostroma set this model to one request at a time.';
const FALLBACK_EN = 'The model could not start with several requests at once on this PC, so Nostroma loaded it for one request at a time. Everything still works; helper agents and a second chat wait their turn.';
const PARALLEL_ONE_EN = 'Nostroma set this model to one request at a time: your graphics card is best used that way, because more at once would make every answer slower. Helper agents and a second chat take their turn instead. A smaller context size leaves room for more at once.';

function firstStartEs(ranOut: boolean): string {
  return ranOut ? 'El primer inicio se quedó sin memoria' : 'El primer inicio no terminó';
}

/** The second-try note in Spanish, from the structured change the host made. */
function retryTextEs(info: LoadRetryInfo | null | undefined): string {
  if (!info) return '';
  if (info.kind === 'parallel-fallback') {
    return 'El modelo no pudo arrancar con varias solicitudes a la vez en este equipo, así que Nostroma lo cargó para una solicitud a la vez. Todo sigue funcionando; los agentes de ayuda y un segundo chat esperan su turno.';
  }
  if (info.kind === 'pinned-memory') {
    return `Windows no permitió bloquear tanta memoria como pedía el modelo, así que Nostroma volvió a iniciar y bloquea ${info.gib} GB del modelo en lugar de todo. Las respuestas pueden empezar algo más lentas.`;
  }
  if (info.kind === 'resident-budget') {
    return `${firstStartEs(info.ranOut)}, así que Nostroma volvió a iniciar y guarda menos parte del modelo en la RAM (${info.next} GB); más parte se lee del SSD, que es más lento.`;
  }
  if (info.kind === 'low-memory') {
    return `${firstStartEs(info.ranOut)}, así que Nostroma volvió a iniciar en modo de poca memoria: ${info.budget} GB del modelo permanecen en la RAM y el resto se lee del SSD. Es más lento, pero debería cargarse.`;
  }
  const notes: string[] = [];
  if (info.reserve) notes.push(`${info.reserve.next} MiB de memoria de la tarjeta gráfica reservados para otros programas (antes ${info.reserve.was})`);
  if (info.context) notes.push(`un contexto de conversación más corto (${info.context.next} tokens, antes ${info.context.was})`);
  return `Esta tarjeta gráfica no tenía sitio para la caché de expertos del modelo, así que Nostroma volvió a iniciar con ${notes.join(' y ')}. No se guarda nada; cámbialo en los ajustes del modelo si lo quieres de forma permanente.`;
}

/** The note about request slots in Spanish; DFlash2 keeps the existing catalogue sentence. */
function parallelTextEs(info: LoadParallelInfo | null | undefined): string {
  if (!info) return '';
  if (info.kind === 'dflash2') return trIn('es', DFLASH2_EN);
  if (info.kind === 'parallel-fallback') return retryTextEs(info);
  if (info.kind === 'slots') {
    return `Tu tarjeta gráfica tiene sitio para ${info.slots} solicitudes a la vez con este tamaño de contexto, así que Nostroma lo configuró así. Un contexto más pequeño deja sitio para más.`;
  }
  return 'Nostroma configuró este modelo para una solicitud a la vez: tu tarjeta gráfica se usa mejor así, porque más solicitudes a la vez harían más lentas todas las respuestas. Los agentes de ayuda y un segundo chat esperan su turno. Un contexto más pequeño deja sitio para más solicitudes a la vez.';
}

/** The finished or retrying load summary in Spanish, from the structured fields. */
function loadSummaryEs(load: LoadInfo): string {
  if (load.status === 'already-ready') return `${load.label} ya está listo.`;
  if (load.status === 'retrying') return retryTextEs(load.retry);
  if (load.retry) return `${load.label} está listo, tras un segundo intento: ${retryTextEs(load.retry)}`;
  const parallel = load.parallel ? parallelTextEs(load.parallel) : '';
  const pictures = load.pictures ? trIn('es', load.pictures) : '';
  return `${load.label} está listo.${parallel ? ' ' + parallel : ''}${pictures ? ' ' + pictures : ''}`;
}

/** An older host's second-try sentence in Spanish, when the structured retry is not there. */
function retryReasonFromEnglishEs(text: string): string | null {
  const raw = text.trim();
  if (!raw) return null;
  if (raw === FALLBACK_EN) return retryTextEs({ kind: 'parallel-fallback' });
  const prefix = "This graphics card had no room left for the model's expert cache, so Nostroma started again with ";
  const suffix = '. Nothing is saved; change it in the model\'s settings if you want it permanently.';
  if (raw.startsWith(prefix) && raw.endsWith(suffix)) {
    let reserve: { next: number; was: number } | undefined, context: { next: number; was: number } | undefined;
    for (const note of raw.slice(prefix.length, -suffix.length).split(' and ')) {
      const kept = /^(\d+) MiB of graphics memory kept free for other programs \(was (\d+)\)$/.exec(note);
      if (kept) reserve = { next: Number(kept[1]), was: Number(kept[2]) };
      const shorter = /^a shorter conversation context \((\d+) tokens, was (\d+)\)$/.exec(note);
      if (shorter) context = { next: Number(shorter[1]), was: Number(shorter[2]) };
    }
    if (reserve || context) return retryTextEs({ kind: 'expert-cache', ...(reserve ? { reserve } : {}), ...(context ? { context } : {}) });
  }
  let match = /^Windows would not lock as much memory as the model asked for, so Nostroma started again and locks (\d+) GB of the model instead of all of it\. Replies may start a little slower\.$/.exec(raw);
  if (match) return retryTextEs({ kind: 'pinned-memory', gib: Number(match[1]) });
  match = /^The first start (ran out of memory|did not finish), so Nostroma started again and keeps less of the model in RAM \((\d+) GB\); more of it is read from the SSD, which is slower\.$/.exec(raw);
  if (match) return retryTextEs({ kind: 'resident-budget', ranOut: match[1] === 'ran out of memory', next: Number(match[2]) });
  match = /^The first start (ran out of memory|did not finish), so Nostroma started again in low-memory mode: (\d+) GB of the model stays in RAM and the rest is read from the SSD\. It is slower, but it should load\.$/.exec(raw);
  if (match) return retryTextEs({ kind: 'low-memory', ranOut: match[1] === 'ran out of memory', budget: Number(match[2]) });
  return null;
}

/** A load summary from an older host in Spanish, when the structured fields are not there. */
function loadSummaryFromEnglishEs(text: string): string | null {
  const raw = text.trim();
  if (!raw) return null;
  let match = /^(.+?) is already ready\.$/.exec(raw);
  if (match) return `${match[1]} ya está listo.`;
  match = /^(.+?) is ready, after a second try: (.+)$/.exec(raw);
  if (match) {
    const reason = retryReasonFromEnglishEs(match[2]);
    return reason ? `${match[1]} está listo, tras un segundo intento: ${reason}` : null;
  }
  match = /^(.+?) is ready\.(?: (.*))?$/.exec(raw);
  if (!match) return null;
  const label = match[1];
  let tail = (match[2] ?? '').trim(), parallel = '';
  if (tail.startsWith(DFLASH2_EN)) {
    parallel = parallelTextEs({ kind: 'dflash2' });
    tail = tail.slice(DFLASH2_EN.length).trim();
  } else {
    const slots = /^Your graphics card has room for (\d+) requests at once with this context size, so Nostroma set that\. A smaller context size leaves room for more\.(?: (.*))?$/.exec(tail);
    if (slots) {
      parallel = parallelTextEs({ kind: 'slots', slots: Number(slots[1]) });
      tail = (slots[2] ?? '').trim();
    } else if (tail.startsWith(PARALLEL_ONE_EN)) {
      parallel = parallelTextEs({ kind: 'one' });
      tail = tail.slice(PARALLEL_ONE_EN.length).trim();
    }
  }
  let pictures = '';
  if (tail) {
    const translated = trIn('es', tail);
    if (translated === tail) return null;
    pictures = translated;
  }
  return `${label} está listo.${parallel ? ' ' + parallel : ''}${pictures ? ' ' + pictures : ''}`;
}

/** The present or past stop sentence, one per stopped model; empty when the language is not Spanish or there are no costs. */
export function evictionStopText(eviction: JobEviction | null | undefined, language: string): string {
  if (language !== 'es' || !eviction) return '';
  const costs = (eviction.costs ?? []).filter(cost => cost && typeof cost.label === 'string' && cost.label);
  if (!costs.length) return '';
  return costs.map(cost => stopSentenceEs(cost, eviction.phase === 'stopped' ? 'stopped' : 'stopping')).filter(Boolean).join(' ');
}

/** The job summary translated part by part, with the same `tr` the page uses for its catalogue entries. */
export function jobSummaryWith(job: JobTextInfo | null | undefined, language: string, translate: (text: string) => string): string {
  const parts = jobSummaryPartsText(job, language);
  if (parts.length) return parts.map(part => translate(part)).join(' ');
  const text = jobSummaryText(job, language);
  return text ? translate(text) : '';
}

/** The parts of a finished job's summary in Spanish: the load result and the stop sentence are rebuilt, other parts stay for `tr`. */
export function jobSummaryPartsText(job: JobTextInfo | null | undefined, language: string): string[] {
  if (!job) return [];
  if (language === 'es' && job.loadInfo?.kind === 'load') {
    const load = loadSummaryEs(job.loadInfo);
    const parts = job.summaryParts;
    if (parts?.length) {
      const stop = job.eviction?.phase === 'stopped' && typeof job.summaryEvictionPart === 'number'
        ? evictionStopText(job.eviction, language) : '';
      return parts.map((part, index) => typeof job.summaryEvictionPart === 'number' && index === job.summaryEvictionPart
        ? (stop || part) : index === parts.length - 1 ? load : part);
    }
    return [load];
  }
  const parts = job.summaryParts;
  if (!parts?.length) return [];
  const shown = language === 'es' ? parts.map(part => loadSummaryFromEnglishEs(part) ?? part) : parts;
  const stop = language === 'es' && job.eviction?.phase === 'stopped' && typeof job.summaryEvictionPart === 'number'
    ? evictionStopText(job.eviction, language) : '';
  if (!stop) return shown;
  return shown.map((part, index) => index === job.summaryEvictionPart ? stop : part);
}

/** A running job's own summary in Spanish: the stop sentence or the second-try note while it happens, otherwise the host summary. */
export function jobSummaryText(job: JobTextInfo | null | undefined, language: string): string {
  const fallback = job?.summary ?? '';
  if (!job || language !== 'es') return fallback;
  if (job.loadInfo?.kind === 'load') {
    if (job.loadInfo.status === 'retrying') return loadSummaryEs(job.loadInfo);
  }
  const retryReason = retryReasonFromEnglishEs(fallback);
  if (retryReason) return retryReason;
  const stop = job.eviction ? evictionStopText(job.eviction, language) : '';
  if (stop && job.state === 'running' && (job.eviction?.phase === 'stopping' || job.eviction?.phase === 'stopped')) return stop;
  if (stop && job.summaryParts?.length && typeof job.summaryEvictionPart === 'number') return jobSummaryPartsText(job, language).join(' ');
  if (job.loadInfo?.kind === 'load') return loadSummaryEs(job.loadInfo);
  const fromHost = loadSummaryFromEnglishEs(fallback);
  return fromHost ?? fallback;
}

/** The alert of a failed job when the host marked which refusal it is, in the interface language; otherwise the host error as before. */
export function jobErrorSentence(job: JobTextInfo | null | undefined, language: string): string {
  const fallback = job?.error ?? job?.summary ?? '';
  const info = job?.errorInfo;
  if (!fallback || !info) return fallback;
  if (info.kind === 'kept-refusal') return keptRefusalText({ refusal: fallback, labels: Array.isArray(info.labels) ? info.labels : [] }, language);
  if (info.kind === 'disk-short') return planDiskShortText({ ...(info.plan ?? {}), disk_short: fallback }, language);
  return fallback;
}
