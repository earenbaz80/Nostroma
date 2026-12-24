export function sumByCategory(rows) {
  const totals = {};
  for (const [category, amount] of rows) {
    totals[category] = Number(amount);
  }
  return totals;
}
