import type { APIRoute } from 'astro';
import { getCachedStatusSnapshot } from '../../lib/cache';
import { resolveRuntimeEnv } from '../../lib/env';
import { CACHE_TTL_SECONDS } from '../../lib/probes';

export const prerender = false;

export const GET: APIRoute = async () => {
  const env = await resolveRuntimeEnv();
  const { snapshot, cacheHit } = await getCachedStatusSnapshot(env);

  return new Response(JSON.stringify(snapshot), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`,
      'X-Status-Cache': cacheHit ? 'HIT' : 'MISS',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
