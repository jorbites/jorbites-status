import { describe, expect, it, vi } from 'vitest';
import type { Client, ResultSet } from '@libsql/client/web';
import {
  checkBadgeForge,
  checkCmsAuth,
  checkJorbitesApp,
  checkKafkaroni,
  checkNotifier,
  checkTagatoni,
  computeOverallStatus,
  runAllChecks,
} from '../probes';
import type { StatusEnv } from '../types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockTursoClient(rows: Array<Record<string, unknown>>): Client {
  return {
    execute: vi.fn().mockResolvedValue({
      rows,
    } as unknown as ResultSet),
  } as unknown as Client;
}

describe('jorbites-status probes', () => {
  const fixedNow = () => new Date('2026-12-29T10:00:00.000Z');

  it('parses Jorbites /api/health sub-checks and sends X-API-Key', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({
        status: 'ok',
        service: 'jorbites',
        version: '3.9.1',
        checks: {
          mongodb: { status: 'ok', latencyMs: 14 },
          redis: { status: 'ok', latencyMs: 8 },
          upstash: { status: 'ok', latencyMs: 11 },
        },
      })
    );

    const result = await checkJorbitesApp(
      {
        JORBITES_URL: 'https://jorbites.com',
        JORBITES_HEALTH_API_KEY: 'secret-health-key',
      },
      { fetchFn, now: fixedNow }
    );

    expect(fetchFn).toHaveBeenCalledWith(
      'https://jorbites.com/api/health',
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-API-Key': 'secret-health-key' }),
      })
    );
    expect(result.status).toBe('operational');
    expect(result.version).toBe('3.9.1');
    expect(result.subChecks).toHaveLength(3);
    expect(result.subChecks?.[0]).toEqual({
      id: 'mongodb',
      name: 'MongoDB Atlas',
      status: 'operational',
      latencyMs: 14,
    });
  });

  it('reports Jorbites as degraded when Redis fails while MongoDB is up', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({
        status: 'degraded',
        version: '3.9.1',
        checks: {
          mongodb: { status: 'ok', latencyMs: 15 },
          redis: { status: 'error', latencyMs: 3001 },
          upstash: { status: 'disabled' },
        },
      })
    );

    const result = await checkJorbitesApp(
      { JORBITES_HEALTH_API_KEY: 'secret-health-key' },
      { fetchFn, now: fixedNow }
    );

    expect(result.status).toBe('degraded');
    expect(result.subChecks?.find((c) => c.id === 'redis')?.status).toBe('outage');
    expect(result.subChecks?.find((c) => c.id === 'upstash')?.status).toBe(
      'unconfigured'
    );
  });

  it('falls back to root HTTP check when JORBITES_HEALTH_API_KEY is unset', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('<html>ok</html>', { status: 200 }));

    const result = await checkJorbitesApp(
      { JORBITES_URL: 'https://jorbites.com' },
      { fetchFn, now: fixedNow }
    );

    expect(fetchFn).toHaveBeenCalledWith(
      'https://jorbites.com',
      expect.objectContaining({ method: 'GET' })
    );
    expect(result.status).toBe('operational');
    expect(result.detail).toContain('API key not configured');
  });

  it('checks Badge Forge /health and /version in parallel', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.endsWith('/health')) return jsonResponse({ status: 'ok' });
      if (href.endsWith('/version')) return jsonResponse({ version: '1.4.2' });
      return new Response('Not found', { status: 404 });
    });

    const result = await checkBadgeForge(
      { BADGE_FORGE_URL: 'https://badge-forge.fly.dev' },
      { fetchFn, now: fixedNow }
    );

    expect(result.status).toBe('operational');
    expect(result.version).toBe('1.4.2');
  });

  it('accepts Jorbites Notifier Go APIResponse shape { success: true, data: { status: "healthy" } }', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, data: { status: 'healthy' } })
    );

    const result = await checkNotifier({}, { fetchFn, now: fixedNow });

    expect(result.status).toBe('operational');
    expect(result.httpStatus).toBe(200);
  });

  it('checks CMS Auth Worker /health and handles timeouts cleanly', async () => {
    const timeoutErr = new Error('Timed out');
    timeoutErr.name = 'TimeoutError';
    const fetchFn = vi.fn().mockRejectedValue(timeoutErr);

    const result = await checkCmsAuth({}, { fetchFn, now: fixedNow });

    expect(result.status).toBe('outage');
    expect(result.detail).toBe('Request timed out');
  });

  it('detects fresh vs stale Kafkaroni Turso heartbeats', async () => {
    const freshClient = mockTursoClient([
      {
        topic: 'analytics-events',
        partition: 0,
        next_offset: 4201,
        last_event_ts: '2026-12-29T09:50:00.000Z',
        updated_at: '2026-12-29T09:55:00.000Z',
      },
    ]);

    const fresh = await checkKafkaroni(
      {
        KAFKARONI_TURSO_URL: 'libsql://kafkaroni.turso.io',
        KAFKARONI_TURSO_TOKEN: 'ro-token',
      },
      { createTursoClient: () => freshClient, now: fixedNow }
    );
    expect(fresh.status).toBe('operational');
    expect(fresh.meta?.partitions).toBe(1);
    expect(fresh.meta?.totalOffset).toBe(4201);

    const staleClient = mockTursoClient([
      {
        topic: 'analytics-events',
        partition: 0,
        next_offset: 4201,
        last_event_ts: '2026-12-25T09:50:00.000Z',
        updated_at: '2026-12-25T09:55:00.000Z',
      },
    ]);

    const stale = await checkKafkaroni(
      {
        KAFKARONI_TURSO_URL: 'libsql://kafkaroni.turso.io',
        KAFKARONI_TURSO_TOKEN: 'ro-token',
        KAFKARONI_STALE_HOURS: '24',
      },
      { createTursoClient: () => staleClient, now: fixedNow }
    );
    expect(stale.status).toBe('degraded');
    expect(stale.detail).toContain('24h');
  });

  it('summarizes Tagatoni audit state without flagging idle agents as down', async () => {
    const okClient = mockTursoClient([
      {
        total: 120,
        ok_count: 112,
        skipped_count: 7,
        error_count: 1,
        last_attempt: '2026-12-20T12:00:00.000Z',
      },
    ]);

    const healthy = await checkTagatoni(
      {
        TAGATONI_TURSO_URL: 'libsql://tagatoni.turso.io',
        TAGATONI_TURSO_TOKEN: 'ro-token',
      },
      { createTursoClient: () => okClient, now: fixedNow }
    );
    expect(healthy.status).toBe('operational');
    expect(healthy.meta?.auditedTotal).toBe(120);
    expect(healthy.meta?.okCount).toBe(112);

    const failingClient = mockTursoClient([
      {
        total: 10,
        ok_count: 5,
        skipped_count: 0,
        error_count: 5,
        last_attempt: '2026-12-29T09:00:00.000Z',
      },
    ]);
    const degraded = await checkTagatoni(
      {
        TAGATONI_TURSO_URL: 'libsql://tagatoni.turso.io',
        TAGATONI_TURSO_TOKEN: 'ro-token',
      },
      { createTursoClient: () => failingClient, now: fixedNow }
    );
    expect(degraded.status).toBe('degraded');
  });

  it('rolls up overall status ignoring unconfigured optional agents', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('badge-forge') && href.endsWith('/version')) {
        return jsonResponse({ version: '1.0.0' });
      }
      if (href.includes('jorbites-notifier')) {
        return jsonResponse({ success: true, data: { status: 'healthy' } });
      }
      return jsonResponse({ status: 'ok' });
    });

    const env: StatusEnv = {
      JORBITES_URL: 'https://jorbites.com',
      BADGE_FORGE_URL: 'https://badge-forge.fly.dev',
      JORBITES_NOTIFIER_URL: 'https://jorbites-notifier.fly.dev',
      CMS_AUTH_URL: 'https://jorbites-cms-auth.jbonetv5.workers.dev',
    };

    const snapshot = await runAllChecks(env, { fetchFn, now: fixedNow });

    expect(snapshot.overallStatus).toBe('operational');
    expect(snapshot.summary.configured).toBe(4);
    expect(snapshot.summary.operational).toBe(4);
    expect(snapshot.summary.unconfigured).toBe(2);
    expect(computeOverallStatus(snapshot.services)).toBe('operational');
  });
});
