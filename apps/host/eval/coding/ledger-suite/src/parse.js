export function parseEntry(line) {
  const [name, priceCents, quantity] = String(line).split(':').map(part => part.trim());
  return { name, quantity: Number(quantity), priceCents: Number(priceCents) };
}
