import { formatCents } from './money.js';
import { applyDiscount, subtotal } from './totals.js';

export function invoiceTotal(items, discountPercent = 0, taxPercent = 0) {
  const discounted = applyDiscount(subtotal(items), discountPercent);
  return discounted + Math.round(taxPercent);
}

export function invoiceLabel(items, discountPercent = 0, taxPercent = 0) {
  return formatCents(invoiceTotal(items, discountPercent, taxPercent));
}
