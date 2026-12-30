// @ts-check
/** @typedef {{ name: string, priceCents: number, quantity: number }} Item */

/**
 * @param {Item} item
 * @returns {number}
 */
export function lineTotal(item) {
  return item.priceCents * item.quantity;
}

/**
 * @param {number} cents
 * @returns {string}
 */
export function priceLabel(cents) {
  return '$' + (cents / 100).toFixed(2);
}

/**
 * @param {Item[]} items
 * @param {number} discountPercent
 * @returns {number}
 */
export function cartTotal(items, discountPercent = 0) {
  const subtotal = items.reduce((sum, item) => sum + lineTotal(item), 0);
  return Math.round(subtotal * (1 - discountPercent / 100));
}
