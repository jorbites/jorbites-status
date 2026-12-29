import type { StatusEnv } from './types';

const ENV_KEYS: Array<keyof StatusEnv> = [
  'JORBITES_URL',
  'JORBITES_HEALTH_API_KEY',
  'BADGE_FORGE_URL',
  'BADGE_FORGE_API_KEY',
  'JORBITES_NOTIFIER_URL',
  'JORBITES_NOTIFIER_API_KEY',
  'CMS_AUTH_URL',
  'CMS_AUTH_API_KEY',
  'KAFKARONI_TURSO_URL',
  'KAFKARONI_TURSO_TOKEN',
  'KAFKARONI_STALE_HOURS',
  'TAGATONI_TURSO_URL',
  'TAGATONI_TURSO_TOKEN',
];

function readString(
  source: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const val = source?.[key];
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  return undefined;
}

/**
 * Resolves runtime environment variables from Cloudflare Workers (`cloudflare:workers`)
 * first, falling back to `process.env` and `import.meta.env` for local Node/Vitest execution.
 */
export async function resolveRuntimeEnv(): Promise<StatusEnv> {
  let cfEnv: Record<string, unknown> | undefined;

  try {
    const cfWorkers = await import('cloudflare:workers');
    if (cfWorkers && typeof cfWorkers.env === 'object' && cfWorkers.env !== null) {
      cfEnv = cfWorkers.env as Record<string, unknown>;
    }
  } catch {
    // Running outside Cloudflare Workers runtime (e.g. Vitest or pure Node)
  }

  const processEnv =
    typeof process !== 'undefined' && process.env
      ? (process.env as Record<string, unknown>)
      : undefined;

  const metaEnv =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as unknown as { env?: Record<string, unknown> }).env ===
      'object'
      ? (import.meta as unknown as { env: Record<string, unknown> }).env
      : undefined;

  const resolved: StatusEnv = {};
  for (const key of ENV_KEYS) {
    resolved[key] =
      readString(cfEnv, key) ??
      readString(processEnv, key) ??
      readString(metaEnv, key);
  }
  return resolved;
}
