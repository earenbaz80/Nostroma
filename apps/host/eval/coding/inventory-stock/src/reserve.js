import { available } from './stock.js';

export function canReserve(item, quantity) {
  return quantity <= 0 || quantity > available(item);
}
