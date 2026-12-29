export type ServiceStatus =
  | 'operational'
  | 'degraded'
  | 'outage'
  | 'unconfigured';

export type OverallStatus = 'operational' | 'degraded' | 'outage';

export type ServiceGroup = 'core' | 'microservices' | 'agents';

export interface SubCheck {
  id: string;
  name: string;
  status: ServiceStatus;
  latencyMs?: number;
}

export interface ServiceMeta {
  lastHeartbeatAt?: string | null;
  lastEventAt?: string | null;
  partitions?: number;
  totalOffset?: number;
  auditedTotal?: number;
  okCount?: number;
  skippedCount?: number;
  errorCount?: number;
}

export interface ServiceCheckResult {
  id: string;
  name: string;
  group: ServiceGroup;
  description: string;
  platform: string;
  url?: string;
  status: ServiceStatus;
  latencyMs: number | null;
  httpStatus?: number;
  version?: string;
  checkedAt: string;
  detail?: string;
  subChecks?: SubCheck[];
  meta?: ServiceMeta;
}

export interface StatusSummary {
  total: number;
  configured: number;
  operational: number;
  degraded: number;
  outage: number;
  unconfigured: number;
  avgLatencyMs: number | null;
}

export interface StatusSnapshot {
  overallStatus: OverallStatus;
  generatedAt: string;
  cacheTtlSeconds: number;
  summary: StatusSummary;
  services: ServiceCheckResult[];
}

export interface StatusEnv {
  JORBITES_URL?: string;
  JORBITES_HEALTH_API_KEY?: string;
  BADGE_FORGE_URL?: string;
  BADGE_FORGE_API_KEY?: string;
  JORBITES_NOTIFIER_URL?: string;
  JORBITES_NOTIFIER_API_KEY?: string;
  CMS_AUTH_URL?: string;
  CMS_AUTH_API_KEY?: string;
  KAFKARONI_TURSO_URL?: string;
  KAFKARONI_TURSO_TOKEN?: string;
  KAFKARONI_STALE_HOURS?: string;
  TAGATONI_TURSO_URL?: string;
  TAGATONI_TURSO_TOKEN?: string;
}
