import { tr } from '../lib/i18n';

/** What Nostroma collects and where things go: three short blocks (each title and text translated in every language). */
const BLOCKS = [
  { title: "Stays on this computer", text: "Nostroma sends no usage telemetry. Conversations stay on this computer, in Nostroma's data folder." },
  { title: "Leaves only if you choose", text: "When you choose an API model, that conversation and enabled skill instructions are sent to its provider. If you turn on a tunnel, requests to your local server can reach it from outside this computer." },
  { title: "Logs and tools", text: "The UI request log keeps client, timing and token metadata in memory. Native API monitoring can retain request content in memory when enabled. Connected tools access the resources you configure." },
];

export function PrivacyNotes() {
  return <div className="privacy-notes" aria-label={tr("Collection and logs")}>
    {tr(BLOCKS.map(block => <section key={block.title} className="privacy-notes__block">
      <h3 className="privacy-notes__title">{tr(block.title)}</h3>
      <p>{tr(block.text)}</p>
    </section>))}
  </div>;
}
