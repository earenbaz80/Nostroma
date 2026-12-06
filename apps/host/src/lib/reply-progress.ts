/**
 * How far the answer that is arriving has come: the share the thinking ring
 * fills with (`--nono-progress`, drawn around Nono's eyes).
 *
 * Nothing in the protocol says how long an answer will be, so the fraction is
 * measured against this chat's own answers: the median of the last finished
 * replies, the ones before the reply in flight. A median, not a mean, so one
 * long answer does not stretch the gauge for the next one; a chat with no answer
 * yet uses the fallback below, about a screenful. While text can still arrive the
 * ring stops at REPLY_STREAM_CAP: a ring that is full before the answer is over
 * would say the reply is finished when it is not. A finished answer is 1.
 */

/** A screenful of prose, for the first answer of a chat. */
export const REPLY_FALLBACK_CHARS = 1200;
/** A very short answer is not a gauge: the next one would fill the ring at once. */
export const REPLY_MIN_EXPECTED_CHARS = 240;
/** Full is reserved for an answer that ended. */
export const REPLY_STREAM_CAP = 0.95;
/** How many finished answers the median reads. */
export const REPLY_SAMPLE = 12;

/** The least a reply in this chat usually runs, from the finished replies given. */
export function expectedReplyChars(previous: readonly string[]): number {
  const lengths = previous
    .filter((text) => text.trim())
    .map((text) => text.length)
    .sort((a, b) => a - b);
  if (!lengths.length) return REPLY_FALLBACK_CHARS;
  const middle = lengths.length >> 1;
  const median = lengths.length % 2 ? lengths[middle] : Math.round((lengths[middle - 1] + lengths[middle]) / 2);
  return Math.max(REPLY_MIN_EXPECTED_CHARS, median);
}

/**
 * The finished answers a chat has, newest last: assistant messages that ended,
 * carry text and are not the reply still arriving. The shape is structural so
 * the chat's own Message type fits without this module importing it.
 */
export function finishedReplies(
  messages: readonly { id: string; role: string; content: string; streaming?: boolean; error?: string }[],
  currentId?: string,
): string[] {
  return messages
    .filter((m) => m.role === 'assistant' && m.id !== currentId && !m.streaming && !m.error && m.content.trim())
    .slice(-REPLY_SAMPLE)
    .map((m) => m.content);
}

/** The share of the reply that is already here, 0 to 1. */
export function replyProgress({ content, streaming, previous }: { content: string; streaming: boolean; previous: readonly string[] }): number {
  if (!content.trim()) return 0;
  if (!streaming) return 1;
  const share = content.length / expectedReplyChars(previous);
  return Math.min(REPLY_STREAM_CAP, Math.round(share * 1000) / 1000);
}
