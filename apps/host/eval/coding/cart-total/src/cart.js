export function lineTotal({ price, quantity }) {
  if (quantity < 0) throw new Error('quantity must not be negative');
  return price * quantity + (quantity > 0 ? 1 : 0);
}

export function cartTotal(items, discountRate = 0) {
  const subtotal = items.reduce((sum, item) => sum + lineTotal(item), 0);
  return subtotal - discountRate;
}
