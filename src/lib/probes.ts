import { createClient, type Client } from '@libsql/client/web';
import type {
  OverallStatus,
  ServiceCheckResult,
  ServiceStatus,
  StatusEnv,
  StatusSnapshot,
  SubCheck,
} from './types';

export const DEFAULT_URLS = {
  jorbites: 'https://jorbites.com',
  badgeForge: 'https://badge-forge.fly.dev',
  notifier: 'https://jorbites-notifier.fly.dev',
  cmsAuth: 'https://jorbites-cms-auth.jbonetv5.workers.dev',
} as const;

export const DEFAULT_HTTP_TIMEOUT_MS = 5000;
export const DEFAULT_KAFKARONI_STALE_HOURS = 24;
export const CACHE_TTL_SECONDS = 15;

export interface ProbeDependencies {
  fetchFn?: typeof fetch;
  createTursoClient?: (url: string, authToken?: string) => Client;
  now?: () => Date;
  timeoutMs?: number;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'bigint') return Number(val);
  if (typeof val === 'string') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function classifyFetchError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return 'Request timed out';
    }
  }
  return 'Service unreachable';
}

function mapDependencyStatus(raw: unknown): ServiceStatus {
  if (raw === 'ok') return 'operational';
  if (raw === 'disabled') return 'unconfigured';
  return 'outage';
}

async function timedFetch(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ response: Response; latencyMs: number }> {
  const startedAt = performance.now();
  const response = await fetchFn(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  return { response, latencyMs };
}

function defaultTursoClient(url: string, authToken?: string): Client {
  return createClient({
    url,
    authToken: authToken || undefined,
  });
}

export async function checkJorbitesApp(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<ServiceCheckResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const baseUrl = stripTrailingSlash(env.JORBITES_URL || DEFAULT_URLS.jorbites);
  const apiKey = env.JORBITES_HEALTH_API_KEY;
  const checkedAt = now().toISOString();

  const baseResult = {
    id: 'jorbites',
    name: 'Jorbites Web App',
    group: 'core' as const,
    description: 'Main Next.js platform, MongoDB Atlas, Redis drafts & rate limiting',
    platform: 'Vercel',
    url: baseUrl,
    checkedAt,
  };

  if (apiKey) {
    try {
      const { response, latencyMs } = await timedFetch(
        fetchFn,
        `${baseUrl}/api/health`,
        {
          method: 'GET',
          headers: {
            'X-API-Key': apiKey,
            Accept: 'application/json',
          },
        },
        timeoutMs
      );

      if (response.status === 401 || response.status === 403) {
        return {
          ...baseResult,
          status: 'degraded',
          latencyMs,
          httpStatus: response.status,
          detail: 'Health API key rejected',
        };
      }

      const payload = (await response.json().catch(() => null)) as {
        status?: string;
        version?: string;
        checks?: Record<string, { status?: string; latencyMs?: number }>;
      } | null;

      if (!payload || typeof payload.status !== 'string') {
        return {
          ...baseResult,
          status: response.ok ? 'degraded' : 'outage',
          latencyMs,
          httpStatus: response.status,
          detail: response.ok ? 'Unexpected health payload' : `HTTP ${response.status}`,
        };
      }

      const subChecks: SubCheck[] = [];
      if (payload.checks?.mongodb) {
        subChecks.push({
          id: 'mongodb',
          name: 'MongoDB Atlas',
          status: mapDependencyStatus(payload.checks.mongodb.status),
          latencyMs: payload.checks.mongodb.latencyMs,
        });
      }
      if (payload.checks?.redis) {
        subChecks.push({
          id: 'redis',
          name: 'Redis',
          status: mapDependencyStatus(payload.checks.redis.status),
          latencyMs: payload.checks.redis.latencyMs,
        });
      }
      if (payload.checks?.upstash) {
        subChecks.push({
          id: 'upstash',
          name: 'Upstash Rate Limit',
          status: mapDependencyStatus(payload.checks.upstash.status),
          latencyMs: payload.checks.upstash.latencyMs,
        });
      }

      const status: ServiceStatus =
        payload.status === 'ok' && response.ok
          ? 'operational'
          : payload.status === 'degraded'
            ? 'degraded'
            : 'outage';

      return {
        ...baseResult,
        status,
        latencyMs,
        httpStatus: response.status,
        version: payload.version,
        detail:
          status === 'degraded'
            ? 'Auxiliary cache or rate limiter degraded'
            : status === 'outage'
              ? 'Primary database check failed'
              : undefined,
        subChecks: subChecks.length > 0 ? subChecks : undefined,
      };
    } catch (err) {
      return {
        ...baseResult,
        status: 'outage',
        latencyMs: null,
        detail: classifyFetchError(err),
      };
    }
  }

  // Fallback when JORBITES_HEALTH_API_KEY is not configured yet
  try {
    const { response, latencyMs } = await timedFetch(
      fetchFn,
      baseUrl,
      { method: 'GET', redirect: 'follow' },
      timeoutMs
    );
    return {
      ...baseResult,
      status: response.ok ? 'operational' : 'outage',
      latencyMs,
      httpStatus: response.status,
      detail: response.ok
        ? 'HTTP probe only (health API key not configured)'
        : `HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      ...baseResult,
      status: 'outage',
      latencyMs: null,
      detail: classifyFetchError(err),
    };
  }
}

export async function checkBadgeForge(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<ServiceCheckResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const baseUrl = stripTrailingSlash(env.BADGE_FORGE_URL || DEFAULT_URLS.badgeForge);
  const checkedAt = now().toISOString();

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (env.BADGE_FORGE_API_KEY) {
    headers['X-API-Key'] = env.BADGE_FORGE_API_KEY;
  }

  const baseResult = {
    id: 'badge-forge',
    name: 'Badge Forge',
    group: 'microservices' as const,
    description: 'Rust achievement badges & user level evaluation worker',
    platform: 'Fly.io · cdg',
    checkedAt,
  };

  try {
    const [healthOutcome, versionOutcome] = await Promise.allSettled([
      timedFetch(fetchFn, `${baseUrl}/health`, { method: 'GET', headers }, timeoutMs),
      timedFetch(fetchFn, `${baseUrl}/version`, { method: 'GET', headers }, timeoutMs),
    ]);

    if (healthOutcome.status === 'rejected') {
      return {
        ...baseResult,
        status: 'outage',
        latencyMs: null,
        detail: classifyFetchError(healthOutcome.reason),
      };
    }

    const { response, latencyMs } = healthOutcome.value;
    const payload = (await response.json().catch(() => null)) as {
      status?: string;
    } | null;

    let version: string | undefined;
    if (versionOutcome.status === 'fulfilled' && versionOutcome.value.response.ok) {
      const vPayload = (await versionOutcome.value.response
        .json()
        .catch(() => null)) as { version?: string } | null;
      if (typeof vPayload?.version === 'string' && vPayload.version.trim()) {
        version = vPayload.version.trim();
      }
    }

    const healthy = response.ok && payload?.status === 'ok';
    return {
      ...baseResult,
      status: healthy ? 'operational' : response.ok ? 'degraded' : 'outage',
      latencyMs,
      httpStatus: response.status,
      version,
      detail: healthy
        ? undefined
        : response.ok
          ? 'Unexpected health response'
          : `HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      ...baseResult,
      status: 'outage',
      latencyMs: null,
      detail: classifyFetchError(err),
    };
  }
}

export async function checkNotifier(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<ServiceCheckResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const baseUrl = stripTrailingSlash(
    env.JORBITES_NOTIFIER_URL || DEFAULT_URLS.notifier
  );
  const checkedAt = now().toISOString();

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (env.JORBITES_NOTIFIER_API_KEY) {
    headers['X-API-Key'] = env.JORBITES_NOTIFIER_API_KEY;
  }

  const baseResult = {
    id: 'jorbites-notifier',
    name: 'Jorbites Notifier',
    group: 'microservices' as const,
    description: 'Go FIFO notification queue for email and push delivery',
    platform: 'Fly.io · cdg',
    checkedAt,
  };

  try {
    const { response, latencyMs } = await timedFetch(
      fetchFn,
      `${baseUrl}/health`,
      { method: 'GET', headers },
      timeoutMs
    );

    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      status?: string;
      data?: { status?: string };
    } | null;

    const healthy =
      response.ok &&
      ((payload?.success === true && payload?.data?.status === 'healthy') ||
        payload?.status === 'ok' ||
        payload?.status === 'healthy');

    return {
      ...baseResult,
      status: healthy ? 'operational' : response.ok ? 'degraded' : 'outage',
      latencyMs,
      httpStatus: response.status,
      detail: healthy
        ? undefined
        : response.ok
          ? 'Unexpected health response'
          : `HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      ...baseResult,
      status: 'outage',
      latencyMs: null,
      detail: classifyFetchError(err),
    };
  }
}

export async function checkCmsAuth(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<ServiceCheckResult> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const baseUrl = stripTrailingSlash(env.CMS_AUTH_URL || DEFAULT_URLS.cmsAuth);
  const checkedAt = now().toISOString();

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (env.CMS_AUTH_API_KEY) {
    headers['X-API-Key'] = env.CMS_AUTH_API_KEY;
  }

  const baseResult = {
    id: 'jorbites-cms-auth',
    name: 'CMS Auth Worker',
    group: 'microservices' as const,
    description: 'GitHub OAuth exchange worker for Sveltia Content CMS',
    platform: 'Cloudflare Workers',
    checkedAt,
  };

  try {
    const { response, latencyMs } = await timedFetch(
      fetchFn,
      `${baseUrl}/health`,
      { method: 'GET', headers },
      timeoutMs
    );

    const payload = (await response.json().catch(() => null)) as {
      status?: string;
      service?: string;
    } | null;

    const healthy = response.ok && payload?.status === 'ok';
    return {
      ...baseResult,
      status: healthy ? 'operational' : response.ok ? 'degraded' : 'outage',
      latencyMs,
      httpStatus: response.status,
      detail: healthy
        ? undefined
        : response.ok
          ? 'Unexpected health response'
          : `HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      ...baseResult,
      status: 'outage',
      latencyMs: null,
      detail: classifyFetchError(err),
    };
  }
}

export async function checkKafkaroni(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<ServiceCheckResult> {
  const now = deps.now ?? (() => new Date());
  const checkedAt = now().toISOString();
  const staleHoursRaw = Number(env.KAFKARONI_STALE_HOURS);
  const staleHours =
    Number.isFinite(staleHoursRaw) && staleHoursRaw > 0
      ? staleHoursRaw
      : DEFAULT_KAFKARONI_STALE_HOURS;

  const baseResult = {
    id: 'kafkaroni',
    name: 'Kafkaroni',
    group: 'agents' as const,
    description: 'Cookieless Kafka-to-Turso analytics aggregator',
    platform: 'Raspberry Pi · Turso',
    checkedAt,
  };

  if (!env.KAFKARONI_TURSO_URL) {
    return {
      ...baseResult,
      status: 'unconfigured',
      latencyMs: null,
      detail: 'Turso heartbeat credentials not configured',
    };
  }

  const clientFactory = deps.createTursoClient ?? defaultTursoClient;
  const startedAt = performance.now();

  try {
    const client = clientFactory(
      env.KAFKARONI_TURSO_URL,
      env.KAFKARONI_TURSO_TOKEN
    );
    const result = await client.execute(
      `SELECT topic, partition, next_offset, last_event_ts, updated_at
       FROM kafka_offsets
       ORDER BY updated_at DESC`
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));

    if (result.rows.length === 0) {
      return {
        ...baseResult,
        status: 'degraded',
        latencyMs,
        detail: 'Awaiting first Kafka offset commit',
        meta: {
          lastHeartbeatAt: null,
          lastEventAt: null,
          partitions: 0,
          totalOffset: 0,
        },
      };
    }

    let lastHeartbeatAt: string | null = null;
    let lastEventAt: string | null = null;
    let totalOffset = 0;

    for (const row of result.rows) {
      const updatedAt = row.updated_at ? String(row.updated_at) : null;
      const eventTs = row.last_event_ts ? String(row.last_event_ts) : null;
      totalOffset += toNumber(row.next_offset);

      if (updatedAt && (!lastHeartbeatAt || updatedAt > lastHeartbeatAt)) {
        lastHeartbeatAt = updatedAt;
      }
      if (eventTs && (!lastEventAt || eventTs > lastEventAt)) {
        lastEventAt = eventTs;
      }
    }

    const heartbeatMs = lastHeartbeatAt ? Date.parse(lastHeartbeatAt) : NaN;
    const isFresh =
      Number.isFinite(heartbeatMs) &&
      now().getTime() - heartbeatMs <= staleHours * 60 * 60 * 1000;

    return {
      ...baseResult,
      status: isFresh ? 'operational' : 'degraded',
      latencyMs,
      detail: isFresh
        ? undefined
        : `No offset heartbeat in the last ${staleHours}h`,
      meta: {
        lastHeartbeatAt,
        lastEventAt,
        partitions: result.rows.length,
        totalOffset,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('no such table')) {
      return {
        ...baseResult,
        status: 'degraded',
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
        detail: 'Offsets table not initialized yet',
      };
    }
    return {
      ...baseResult,
      status: 'outage',
      latencyMs: null,
      detail: 'Unable to query Turso heartbeat',
    };
  }
}

export async function checkTagatoni(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<ServiceCheckResult> {
  const now = deps.now ?? (() => new Date());
  const checkedAt = now().toISOString();

  const baseResult = {
    id: 'tagatoni',
    name: 'Tagatoni',
    group: 'agents' as const,
    description: 'Autonomous recipe metadata, nutrition & Gantt auditor',
    platform: 'Raspberry Pi · Turso',
    checkedAt,
  };

  if (!env.TAGATONI_TURSO_URL) {
    return {
      ...baseResult,
      status: 'unconfigured',
      latencyMs: null,
      detail: 'Turso state credentials not configured',
    };
  }

  const clientFactory = deps.createTursoClient ?? defaultTursoClient;
  const startedAt = performance.now();

  try {
    const client = clientFactory(
      env.TAGATONI_TURSO_URL,
      env.TAGATONI_TURSO_TOKEN
    );
    const result = await client.execute(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) AS ok_count,
        COALESCE(SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END), 0) AS skipped_count,
        COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error_count,
        MAX(last_attempt) AS last_attempt
       FROM audited_recipes`
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));

    const row = result.rows[0];
    const total = toNumber(row?.total);
    const okCount = toNumber(row?.ok_count);
    const skippedCount = toNumber(row?.skipped_count);
    const errorCount = toNumber(row?.error_count);
    const lastAttempt = row?.last_attempt ? String(row.last_attempt) : null;

    let status: ServiceStatus = 'operational';
    let detail: string | undefined;

    if (total > 0 && okCount === 0 && skippedCount === 0 && errorCount > 0) {
      status = 'degraded';
      detail = `All ${errorCount} audited recipes are in error state`;
    } else if (total > 0 && errorCount >= 3 && errorCount / total >= 0.25) {
      status = 'degraded';
      detail = `Elevated error ratio (${errorCount} of ${total})`;
    } else if (total === 0) {
      detail = 'Idle · awaiting recipes';
    }

    return {
      ...baseResult,
      status,
      latencyMs,
      detail,
      meta: {
        lastHeartbeatAt: lastAttempt,
        auditedTotal: total,
        okCount,
        skippedCount,
        errorCount,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('no such table')) {
      return {
        ...baseResult,
        status: 'operational',
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
        detail: 'Idle · state table not initialized yet',
      };
    }
    return {
      ...baseResult,
      status: 'outage',
      latencyMs: null,
      detail: 'Unable to query Turso audit state',
    };
  }
}

export function computeOverallStatus(
  services: ServiceCheckResult[]
): OverallStatus {
  const configured = services.filter((s) => s.status !== 'unconfigured');
  if (configured.some((s) => s.status === 'outage')) {
    return 'outage';
  }
  if (configured.some((s) => s.status === 'degraded')) {
    return 'degraded';
  }
  return 'operational';
}

export async function runAllChecks(
  env: StatusEnv,
  deps: ProbeDependencies = {}
): Promise<StatusSnapshot> {
  const now = deps.now ?? (() => new Date());
  const services = await Promise.all([
    checkJorbitesApp(env, deps),
    checkBadgeForge(env, deps),
    checkNotifier(env, deps),
    checkCmsAuth(env, deps),
    checkKafkaroni(env, deps),
    checkTagatoni(env, deps),
  ]);

  const operational = services.filter((s) => s.status === 'operational').length;
  const degraded = services.filter((s) => s.status === 'degraded').length;
  const outage = services.filter((s) => s.status === 'outage').length;
  const unconfigured = services.filter((s) => s.status === 'unconfigured').length;
  const configured = services.length - unconfigured;

  const latencies = services
    .map((s) => s.latencyMs)
    .filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms));

  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length)
      : null;

  return {
    overallStatus: computeOverallStatus(services),
    generatedAt: now().toISOString(),
    cacheTtlSeconds: CACHE_TTL_SECONDS,
    summary: {
      total: services.length,
      configured,
      operational,
      degraded,
      outage,
      unconfigured,
      avgLatencyMs,
    },
    services,
  };
}
