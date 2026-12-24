import { parseCsvLine } from './csv.js';
import { sumByCategory } from './aggregate.js';

export function buildReport(csv) {
  const lines = String(csv).trim().split(/\r?\n/);
  const rows = lines.slice(1).map(line => {
    const [, category, amount] = parseCsvLine(line);
    return [category, amount];
  });
  const totals = sumByCategory(rows);
  return Object.keys(totals).map(category => category + '=' + totals[category]).join(';');
}
