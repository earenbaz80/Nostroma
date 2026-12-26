import { formatCents } from './money.js';
import { parseEntry } from './parse.js';
import { lineTotal } from './ledger.js';
import { applyDiscount } from './discount.js';
import { applyTax } from './tax.js';

export function buildSummary(text, discountPercent = 0, taxPercent = 0) {
  const entries = String(text).split('\n').map(parseEntry);
  const subtotal = entries.reduce((sum, entry) => sum + lineTotal(entry), 0);
  const discounted = applyDiscount(subtotal, discountPercent);
  const taxed = applyTax(discounted, taxPercent);
  return formatCents(taxed);
}
