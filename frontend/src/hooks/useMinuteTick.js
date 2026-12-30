import { useEffect, useState } from 'react';

/** Triggers a re-render every 60s so relative "Last seen" timestamps stay current. */
export function useMinuteTick(enabled = true) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 60000);
    return () => clearInterval(id);
  }, [enabled]);
}
