import { useEffect, useRef, useState, type RefObject } from 'react';
import { tr } from '../lib/i18n';
import { Icon } from './ui';
import {
  addLog, addRun, clearLiveConsole, isSandboxLog, isSandboxRun, lineCount,
  markConsoleSeen, recordLog, recordRun, useLiveConsole,
  type ConsoleEntry, type SandboxLog,
} from '../lib/sandbox-console';

/** One thing the frame posts: a line, or the start of a new run. */
type Report = { kind: 'log'; log: SandboxLog } | { kind: 'run'; run: Parameters<typeof addRun>[1] };

/**
 * Listen to the frame and hand over what it posts. Only that frame's own window
 * counts, so a stray page cannot fill the strip by posting the same shape.
 */
function listen(frame: RefObject<HTMLIFrameElement | null>, receive: (report: Report) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.current?.contentWindow) return;
    if (isSandboxLog(event.data)) receive({ kind: 'log', log: event.data });
    else if (isSandboxRun(event.data)) receive({ kind: 'run', run: event.data });
  };
  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}

/**
 * What a sandboxed frame reports, for a document that is thrown away and built
 * again on every change (an artifact): `resetKey` starts a fresh strip, because
 * the page it belonged to is gone.
 */
export function useSandboxLogs(frame: RefObject<HTMLIFrameElement | null>, resetKey?: unknown) {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const serial = useRef(0);

  useEffect(() => listen(frame, report => {
    setEntries(list => (report.kind === 'run'
      ? addRun(list, report.run, ++serial.current)
      : addLog(list, report.log, ++serial.current)));
  }), [frame]);

  useEffect(() => { setEntries([]); }, [resetKey]);

  return { entries, clear: () => setEntries([]) };
}

/**
 * The live page's console. The log lives in lib/sandbox-console.ts, outside this
 * component, so closing the dock and opening it again keeps the runs; `watching`
 * says whether the strip is in front of the person, which is what clears the
 * errors the notice counts.
 */
export function useLiveLogs(frame: RefObject<HTMLIFrameElement | null>, watching: boolean) {
  const { entries, unseen } = useLiveConsole();

  useEffect(() => listen(frame, report => {
    if (report.kind === 'run') recordRun(report.run);
    else recordLog(report.log);
  }), [frame]);

  useEffect(() => { if (watching) markConsoleSeen(); }, [watching, entries]);

  return { entries, unseen, clear: clearLiveConsole };
}

/** The hour a run started, in the reader's clock. */
function runTime(at: number): string {
  try { return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch { return ''; }
}

/**
 * The strip under a preview: the page's own console, uncaught errors and
 * rejected promises. Without it a page that throws is a blank frame with no
 * reason given. A reload keeps the run before it above a separator, and a line
 * the page repeats is one line with `×N`.
 */
export function SandboxConsole({ entries, onClear, label }: { entries: ConsoleEntry[]; onClear: () => void; label: string }) {
  const total = lineCount(entries);
  return <section className="sandbox__console" aria-label={label}>
    <div className="sandbox__console-bar">
      <span>{tr('Console')}</span>
      <span className="sandbox__console-count">{total}</span>
      <span className="spacer" />
      <button type="button" className="workbench__link" disabled={!entries.length} onClick={onClear}><Icon name="trash" size={12} />{tr('Clear')}</button>
    </div>
    <div className="sandbox__console-lines" role="log" aria-live="polite">
      {entries.length
        ? entries.map(entry => entry.kind === 'run'
          ? <p key={entry.id} className="sandbox__console-run" data-at={entry.at}>
            <span>{tr('Run')}</span>
            <span className="sandbox__console-run-page">{entry.page || '/'}</span>
            <span className="sandbox__console-run-at">{runTime(entry.at)}</span>
          </p>
          : <p key={entry.id} className="sandbox__console-line" data-level={entry.level} data-count={entry.count > 1 ? entry.count : undefined}>
            <b>{entry.level}</b><span>{entry.text}</span>
            {entry.count > 1 ? <em className="sandbox__console-times" aria-label={`×${entry.count}`}>×{entry.count}</em> : null}
          </p>)
        : <p className="sandbox__console-line" data-level="empty"><b>›</b><span>{tr('Nothing logged yet.')}</span></p>}
    </div>
  </section>;
}
