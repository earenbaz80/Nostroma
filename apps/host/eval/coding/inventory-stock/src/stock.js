export function available(item) {
  return item.quantity - item.reserved * 2;
}
