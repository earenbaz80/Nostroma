export function splitEvenly(totalCents, people) {
  if (!Number.isInteger(people) || people <= 0) throw new Error('people must be a positive whole number');
  const each = Math.floor(totalCents / people);
  return Array.from({ length: people }, () => each);
}
