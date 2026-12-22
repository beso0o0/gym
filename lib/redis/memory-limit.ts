import "server-only";

/** Upper bound on tracked keys, so an attacker rotating keys cannot grow the process memory. */
export const MEMORY_LIMIT_MAX_KEYS = 10_000;

type Window = { count: number; resetAt: number };

/**
 * Fixed-window counters in this process, used only while Redis cannot answer. Each function
 * instance counts on its own, so the effective limit is (limit x running instances): weaker than
 * Redis, but never unlimited.
 */
export function createMemoryLimiter(maxKeys: number = MEMORY_LIMIT_MAX_KEYS) {
  const windows = new Map<string, Window>(); // insertion order = oldest window first

  function makeRoom(now: number) {
    if (windows.size < maxKeys) return;
    for (const [key, w] of windows) if (w.resetAt <= now) windows.delete(key);
    // Still full: drop the oldest windows. Refusing new keys instead would lock everyone else out.
    for (const key of windows.keys()) {
      if (windows.size < maxKeys) break;
      windows.delete(key);
    }
  }

  return {
    /** Counts this hit and returns the hits so far in the current window, including this one. */
    count(key: string, windowMs: number, now: number = Date.now()): number {
      const current = windows.get(key);
      if (current && current.resetAt > now) return ++current.count;
      windows.delete(key); // re-insert at the end, so the order stays oldest first
      makeRoom(now);
      windows.set(key, { count: 1, resetAt: now + windowMs });
      return 1;
    },
    clear(key: string): void {
      windows.delete(key);
    },
    reset(): void {
      windows.clear();
    },
    get size(): number {
      return windows.size;
    },
  };
}
