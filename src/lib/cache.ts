import { CACHE_TTL_SECONDS, runAllChecks } from './probes';
import type { StatusEnv, StatusSnapshot } from './types';

interface MemoryCacheEntry {
  snapshot: StatusSnapshot;
  expiresAt: number;
}

let memoryCache: MemoryCacheEntry | null = null;
let inflightPromise: Promise<StatusSnapshot> | null = null;

/**
 * Returns a cached StatusSnapshot (TTL = 15s) to prevent upstream DoS amplification
 * on public traffic bursts while keeping the status page near real-time.
 */
export async function getCachedStatusSnapshot(
  env: StatusEnv
): Promise<{ snapshot: StatusSnapshot; cacheHit: boolean }> {
  const nowMs = Date.now();

  if (memoryCache && memoryCache.expiresAt > nowMs) {
    return { snapshot: memoryCache.snapshot, cacheHit: true };
  }

  if (inflightPromise) {
    const snapshot = await inflightPromise;
    return { snapshot, cacheHit: true };
  }

  inflightPromise = runAllChecks(env)
    .then((snapshot) => {
      memoryCache = {
        snapshot,
        expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
      };
      return snapshot;
    })
    .finally(() => {
      inflightPromise = null;
    });

  const snapshot = await inflightPromise;
  return { snapshot, cacheHit: false };
}

export function resetStatusCache(): void {
  memoryCache = null;
  inflightPromise = null;
}
