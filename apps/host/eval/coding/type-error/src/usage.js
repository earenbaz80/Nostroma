// @ts-check
import { cartTotal, priceLabel } from './price.js';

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
  return `${priceLabel(cents)} (total ${cartTotal(SAMPLE_ITEMS, 10) / 100})`;
}

export const SAMPLE_LINE = reportLine('2850');
