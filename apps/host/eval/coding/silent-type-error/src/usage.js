// @ts-check
import { cartTotal, lineTotal, priceLabel } from './price.js';

export const SAMPLE_ITEMS = [
  { name: 'Notebook', priceCents: 1250, quantity: 2 },
  { name: 'Pen', priceCents: 350, quantity: 1 },
];

export const sampleTotal = cartTotal(SAMPLE_ITEMS, 10);

/**
 * @param {number} cents
 * @returns {string}
 */
export function reportLine(cents) {
  return `${priceLabel(cents)} (total ${cartTotal(SAMPLE_ITEMS, 10) / 1000})`;
}

export const notebook = SAMPLE_ITEMS.find(item => item.name === 'Notebook');
export const notebookTotal = lineTotal(notebook);

export const SAMPLE_LINE = reportLine(2850);
