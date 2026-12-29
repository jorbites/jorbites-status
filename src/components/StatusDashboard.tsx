import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type {
  OverallStatus,
  ServiceCheckResult,
  ServiceGroup,
  ServiceStatus,
  StatusSnapshot,
  SubCheck,
} from '../lib/types';
import BrandMark from './BrandMark';

interface StatusDashboardProps {
  initialSnapshot: StatusSnapshot;
}

const AUTO_REFRESH_SECONDS = 30;
const MIN_LATENCY_SCALE_MS = 250;

const GROUP_META: Array<{
  key: ServiceGroup;
  title: string;
  subtitle: string;
}> = [
  {
    key: 'core',
    title: 'Core platform',
    subtitle: 'Web app, MongoDB Atlas, Redis, and rate limiting',
  },
  {
    key: 'microservices',
    title: 'Microservices',
    subtitle: 'Fly.io workers and Cloudflare OAuth edge',
  },
  {
    key: 'agents',
    title: 'Background agents',
    subtitle: 'Raspberry Pi pipelines monitored via Turso',
  },
];

const STATUS_TONE: Record<
  ServiceStatus,
  { label: string; dot: string; text: string; bar: string }
> = {
  operational: {
    label: 'Operational',
    dot: 'bg-[#c5f0a4]',
    text: 'text-[#c5f0a4]',
    bar: 'bg-[#c5f0a4]/75',
  },
  degraded: {
    label: 'Degraded',
    dot: 'bg-[#d4a74a]',
    text: 'text-[#d4a74a]',
    bar: 'bg-[#d4a74a]/80',
  },
  outage: {
    label: 'Outage',
    dot: 'bg-[#e5484d]',
    text: 'text-[#e5484d]',
    bar: 'bg-[#e5484d]/80',
  },
  unconfigured: {
    label: 'Not configured',
    dot: 'bg-[#85858b]',
    text: 'text-[#85858b]',
    bar: 'bg-[#85858b]/40',
  },
};

const OVERALL_COPY: Record<
  OverallStatus,
  {
    title: string;
    description: string;
    dot: string;
    ring: string;
  }
> = {
  operational: {
    title: 'All systems operational',
    description:
      'Every configured Jorbites service and pipeline is responding normally',
    dot: 'bg-[#c5f0a4]',
    ring: 'bg-[#c5f0a4]/15',
  },
  degraded: {
    title: 'Partial degradation',
    description:
      'One or more Jorbites services or background pipelines are degraded',
    dot: 'bg-[#d4a74a]',
    ring: 'bg-[#d4a74a]/15',
  },
  outage: {
    title: 'Service disruption',
    description:
      'At least one monitored Jorbites service is unreachable or failing',
    dot: 'bg-[#e5484d]',
    ring: 'bg-[#e5484d]/15',
  },
};

function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(n);
}

function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(11, 19)} UTC`;
}

function formatRelativeTime(
  iso: string | null | undefined,
  nowMs: number | null
): string {
  if (!iso) return 'never';
  if (nowMs === null) return formatUtcTime(iso);
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function formatPlatformMeta(platform: string, version?: string): string {
  return version ? `${platform} · v${version}` : platform;
}

function computeBarPercent(latencyMs: number | null, maxLatencyMs: number): number {
  if (latencyMs === null || latencyMs <= 0) return 0;
  const ratio = latencyMs / Math.max(maxLatencyMs, MIN_LATENCY_SCALE_MS);
  return Math.max(6, Math.min(100, Math.round(ratio * 100)));
}

function SubCheckItem({ check }: { check: SubCheck }) {
  const tone = STATUS_TONE[check.status];
  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-[#ededed]/[0.07] bg-[#141415] px-2 py-1 text-[12px] leading-4">
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`}
        aria-hidden="true"
      />
      <span className="text-[#ededed]">{check.name}</span>
      {check.status === 'unconfigured' ? (
        <span className="font-mono text-[#85858b]">disabled</span>
      ) : typeof check.latencyMs === 'number' ? (
        <span className="font-mono tabular-nums text-[#85858b]">
          {check.latencyMs} ms
        </span>
      ) : (
        <span className={`font-mono ${tone.text}`}>
          {tone.label.toLowerCase()}
        </span>
      )}
    </span>
  );
}

function ServiceRow({
  service,
  maxLatencyMs,
  nowMs,
}: {
  service: ServiceCheckResult;
  maxLatencyMs: number;
  nowMs: number | null;
}) {
  const tone = STATUS_TONE[service.status];
  const barPct = computeBarPercent(service.latencyMs, maxLatencyMs);

  return (
    <div className="px-5 py-4 transition-colors duration-150 ease-[var(--ease-observatory)] hover:bg-[#ededed]/[0.02]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        {/* Left: single status dot column + service identity */}
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={`mt-2 h-2 w-2 shrink-0 rounded-full ${tone.dot}`}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              {service.url ? (
                <a
                  href={service.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group inline-flex items-center gap-1 text-[14px] font-medium leading-5 text-[#ededed] transition-colors duration-150 hover:text-[#c5f0a4]"
                >
                  <span>{service.name}</span>
                  <ArrowUpRight
                    className="h-4 w-4 text-[#85858b] transition-colors duration-150 group-hover:text-[#c5f0a4]"
                    strokeWidth={1.5}
                  />
                </a>
              ) : (
                <h3 className="text-[14px] font-medium leading-5 text-[#ededed]">
                  {service.name}
                </h3>
              )}
              <span className="font-mono text-[12px] leading-4 text-[#85858b]">
                {formatPlatformMeta(service.platform, service.version)}
              </span>
            </div>

            <p className="mt-1 text-[13px] leading-5 text-[#a1a1a6]">
              {service.description}
            </p>

            {service.detail && (
              <p className="mt-1 font-mono text-[12px] leading-4 text-[#85858b]">
                {service.detail}
              </p>
            )}

            {service.subChecks && service.subChecks.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {service.subChecks.map((check) => (
                  <SubCheckItem key={check.id} check={check} />
                ))}
              </div>
            )}

            {service.meta && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] leading-4 tabular-nums text-[#85858b]">
                {service.meta.lastHeartbeatAt !== undefined && (
                  <span>
                    {service.id === 'tagatoni' ? 'Last audit' : 'Heartbeat'}{' '}
                    <span className="text-[#ededed]">
                      {formatRelativeTime(service.meta.lastHeartbeatAt, nowMs)}
                    </span>
                  </span>
                )}
                {service.meta.lastEventAt && (
                  <span>
                    Last event{' '}
                    <span className="text-[#ededed]">
                      {formatRelativeTime(service.meta.lastEventAt, nowMs)}
                    </span>
                  </span>
                )}
                {typeof service.meta.partitions === 'number' && (
                  <span>
                    Partitions{' '}
                    <span className="text-[#ededed]">
                      {service.meta.partitions}
                    </span>
                  </span>
                )}
                {typeof service.meta.totalOffset === 'number' && (
                  <span>
                    Offset{' '}
                    <span className="text-[#ededed]">
                      {formatNumber(service.meta.totalOffset)}
                    </span>
                  </span>
                )}
                {typeof service.meta.auditedTotal === 'number' && (
                  <>
                    <span>
                      Audited{' '}
                      <span className="text-[#ededed]">
                        {formatNumber(service.meta.okCount ?? 0)} ok
                      </span>
                    </span>
                    {(service.meta.skippedCount ?? 0) > 0 && (
                      <span>
                        Skipped{' '}
                        <span className="text-[#ededed]">
                          {formatNumber(service.meta.skippedCount ?? 0)}
                        </span>
                      </span>
                    )}
                    {(service.meta.errorCount ?? 0) > 0 && (
                      <span className="text-[#d4a74a]">
                        Errors {formatNumber(service.meta.errorCount ?? 0)}
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: aligned status, proportional latency bar, and mono readout */}
        <div className="flex shrink-0 items-center justify-between gap-4 pl-5 sm:w-56 sm:flex-col sm:items-end sm:gap-2 sm:pl-0">
          <span className={`text-[13px] font-medium leading-5 ${tone.text}`}>
            {tone.label}
          </span>

          <div className="flex items-center gap-3">
            <div
              className="h-1 w-20 overflow-hidden rounded-full bg-[#ededed]/[0.07]"
              aria-hidden="true"
            >
              {barPct > 0 && (
                <div
                  className={`h-full rounded-full ${tone.bar}`}
                  style={{ width: `${barPct}%` }}
                />
              )}
            </div>
            <span className="w-16 text-right font-mono text-[12px] leading-4 tabular-nums text-[#a1a1a6]">
              {typeof service.latencyMs === 'number'
                ? `${service.latencyMs} ms`
                : service.httpStatus
                  ? `HTTP ${service.httpStatus}`
                  : '—'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function StatusDashboard({
  initialSnapshot,
}: StatusDashboardProps) {
  const [snapshot, setSnapshot] = useState<StatusSnapshot>(initialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [countdown, setCountdown] = useState(AUTO_REFRESH_SECONDS);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const fetchLatest = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await fetch('/api/status', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const next = (await res.json()) as StatusSnapshot;
      setSnapshot(next);
      setNowMs(Date.now());
      setCountdown(AUTO_REFRESH_SECONDS);
    } catch {
      setRefreshError('Could not refresh status — showing last completed check');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    setNowMs(Date.now());
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void fetchLatest();
          return AUTO_REFRESH_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchLatest]);

  const hero = OVERALL_COPY[snapshot.overallStatus];
  const maxLatencyMs = snapshot.services.reduce(
    (max, item) =>
      typeof item.latencyMs === 'number' && item.latencyMs > max
        ? item.latencyMs
        : max,
    0
  );

  return (
    <div className="mx-auto flex min-h-screen max-w-4xl flex-col px-6 py-8 sm:py-12">
      {/* Quiet top bar */}
      <header className="animate-enter flex flex-col gap-4 border-b border-[#ededed]/[0.08] pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <BrandMark className="h-8 w-8 shrink-0" />
          <div className="flex flex-col gap-1">
            <h1 className="text-[16px] font-medium leading-none text-[#ededed]">
              Jorbites Status
            </h1>
            <p className="text-[13px] leading-4 text-[#85858b]">
              Live telemetry for Jorbites services and Raspberry Pi pipelines
            </p>
          </div>
        </div>

        <nav
          aria-label="Status controls"
          className="flex flex-wrap items-center gap-4"
        >
          <a
            href="https://jorbites.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[13px] leading-5 text-[#a1a1a6] transition-colors duration-150 hover:text-[#ededed]"
          >
            <span>jorbites.com</span>
            <ArrowUpRight className="h-4 w-4 text-[#85858b]" strokeWidth={1.5} />
          </a>

          <button
            type="button"
            onClick={() => {
              setAutoRefresh((prev) => !prev);
              setCountdown(AUTO_REFRESH_SECONDS);
            }}
            className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 font-mono text-[12px] leading-4 tabular-nums text-[#a1a1a6] transition-colors duration-150 hover:bg-[#19191b] hover:text-[#ededed]"
            aria-pressed={autoRefresh}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                autoRefresh ? 'bg-[#c5f0a4]' : 'bg-[#85858b]'
              }`}
              aria-hidden="true"
            />
            <span>{autoRefresh ? `Auto ${countdown}s` : 'Auto paused'}</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchLatest()}
            disabled={refreshing}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-[#ededed]/10 bg-[#232325] px-3 text-[13px] font-medium leading-5 text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-observatory)] hover:border-[#ededed]/20 hover:bg-[#2a2a2d] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 text-[#a1a1a6] ${refreshing ? 'animate-spin' : ''}`}
              strokeWidth={1.5}
            />
            <span>Refresh</span>
          </button>
        </nav>
      </header>

      {/* Primary telemetry readout */}
      <section
        className="animate-enter mt-8 rounded-xl border border-[#ededed]/[0.08] bg-[#19191b] p-6"
        aria-live="polite"
      >
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${hero.ring}`}
              aria-hidden="true"
            >
              <span className={`h-2 w-2 rounded-full ${hero.dot}`} />
            </span>
            <div>
              <h2 className="text-[24px] font-medium leading-7 text-[#ededed]">
                {hero.title}
              </h2>
              <p className="mt-2 text-[13px] leading-5 text-[#a1a1a6]">
                {hero.description}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6 border-t border-[#ededed]/[0.08] pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
            <div>
              <p className="text-[12px] leading-4 text-[#85858b]">Operational</p>
              <p className="mt-2 font-mono text-[20px] font-medium leading-none tabular-nums text-[#ededed]">
                {snapshot.summary.operational}/{snapshot.summary.configured}
              </p>
            </div>
            <div>
              <p className="text-[12px] leading-4 text-[#85858b]">Avg latency</p>
              <p className="mt-2 font-mono text-[20px] font-medium leading-none tabular-nums text-[#ededed]">
                {snapshot.summary.avgLatencyMs !== null
                  ? `${snapshot.summary.avgLatencyMs} ms`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[12px] leading-4 text-[#85858b]">Checked</p>
              <p
                className="mt-2 font-mono text-[14px] leading-5 tabular-nums text-[#ededed]"
                title={snapshot.generatedAt}
              >
                {formatRelativeTime(snapshot.generatedAt, nowMs)}
              </p>
            </div>
          </div>
        </div>

        {refreshError && (
          <p className="mt-4 rounded-lg border border-[#ededed]/[0.08] bg-[#141415] px-3 py-2 font-mono text-[12px] leading-4 text-[#d4a74a]">
            {refreshError}
          </p>
        )}
      </section>

      {/* Service Groups */}
      <main className="mt-8 flex-1 space-y-8">
        {GROUP_META.map((group) => {
          const items = snapshot.services.filter((s) => s.group === group.key);
          if (items.length === 0) return null;
          const onlineCount = items.filter(
            (i) => i.status === 'operational'
          ).length;
          const configuredCount = items.filter(
            (i) => i.status !== 'unconfigured'
          ).length;

          return (
            <section key={group.key} className="animate-enter">
              <div className="mb-2 flex items-baseline justify-between gap-4 px-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h2 className="text-[14px] font-medium leading-5 text-[#ededed]">
                    {group.title}
                  </h2>
                  <span className="hidden text-[13px] leading-5 text-[#85858b] sm:inline">
                    {group.subtitle}
                  </span>
                </div>
                <span className="font-mono text-[12px] leading-4 tabular-nums text-[#85858b]">
                  {onlineCount}/{configuredCount} online
                </span>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#ededed]/[0.08] bg-[#19191b] divide-y divide-[#ededed]/[0.06]">
                {items.map((service) => (
                  <ServiceRow
                    key={service.id}
                    service={service}
                    maxLatencyMs={maxLatencyMs}
                    nowMs={nowMs}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </main>

      {/* Footer */}
      <footer className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-[#ededed]/[0.08] pt-6 text-[12px] leading-4 text-[#85858b] sm:flex-row sm:items-center">
        <p className="font-mono tabular-nums">
          Live edge checks · {snapshot.cacheTtlSeconds}s cache ·{' '}
          {formatUtcTime(snapshot.generatedAt)}
        </p>
        <div className="flex items-center gap-4">
          <a
            href="/api/status"
            className="font-mono transition-colors duration-150 hover:text-[#ededed]"
          >
            /api/status
          </a>
          <a
            href="https://jorbites.com"
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors duration-150 hover:text-[#ededed]"
          >
            Jorbites
          </a>
        </div>
      </footer>
    </div>
  );
}
