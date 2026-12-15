import { useEffect, useState } from 'react';

/**
 * The current time, moved on every `everyMs` while `active`: a duration such as "4 min" has to grow while the turn it belongs
 * to runs. Nothing ticks when nothing runs, so a quiet screen stays quiet.
 */
export function useLiveNow(active: boolean, everyMs = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
  return now;
}
