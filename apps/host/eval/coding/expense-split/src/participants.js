export function parseParticipants(text) {
  return String(text).split(',').filter(part => part.length > 0);
}
