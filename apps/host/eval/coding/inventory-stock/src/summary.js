import { available } from './stock.js';

export function stockLines(items) {
  return items
    .map(item => ({ name: item.name, left: available(item) }))
    .filter(entry => entry.left >= 0)
    .map(entry => entry.name + ': ' + entry.left);
}
