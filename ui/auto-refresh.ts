export const AUTO_MIN_INTERVAL_MS = 120_000;
export const RESET_GRACE_MS = 15_000;
export const RESET_MIN_GAP_MS = 30_000;
export const AUTO_FAILURE_BACKOFF_MS = [60_000, 120_000, 300_000, 600_000] as const;

export type AutoRefreshReason = 'activity' | 'reset';

export interface ActivitySnapshot {
  conversationId: string | null;
  updatedAtMs: number | null;
  turns: number;
}

export interface LocalSessionLike {
  conversationId?: string | null;
  updatedAt?: string | null;
  turns?: number;
}

export interface QuotaLike {
  fetchedAt?: string | null;
  groups?: Array<{
    buckets?: Array<{
      resetTime?: string | null;
    }>;
  }>;
}

export interface AutoRefreshDecisionInput {
  isVisible: boolean;
  isRefreshing: boolean;
  didInitialAutoFetch: boolean;
  hasPendingActivity: boolean;
  quota: QuotaLike | null;
  nowMs: number;
  lastAutoAttemptMs: number;
  nextAutoAllowedMs: number;
}

export function extractActivitySnapshot(
  session: LocalSessionLike | null | undefined,
): ActivitySnapshot | null {
  if (!session) return null;
  const parsedMs = session.updatedAt ? Date.parse(session.updatedAt) : NaN;
  const updatedAtMs = Number.isFinite(parsedMs) ? parsedMs : null;
  const turns = typeof session.turns === 'number' && Number.isFinite(session.turns) ? session.turns : 0;
  const conversationId =
    typeof session.conversationId === 'string' && session.conversationId ? session.conversationId : null;
  if (conversationId === null && updatedAtMs === null && turns === 0) {
    return null;
  }
  return {
    conversationId,
    updatedAtMs,
    turns,
  };
}

export function hasNewActivity(
  prev: ActivitySnapshot | null,
  next: ActivitySnapshot | null,
): boolean {
  if (!prev || !next) return false;
  if (next.updatedAtMs !== null && (prev.updatedAtMs === null || next.updatedAtMs > prev.updatedAtMs)) {
    return true;
  }
  if (
    next.conversationId !== null &&
    next.conversationId === prev.conversationId &&
    next.turns > prev.turns
  ) {
    return true;
  }
  return false;
}

export function hasCrossedResetBoundary(
  quota: QuotaLike | null | undefined,
  nowMs: number,
  graceMs: number = RESET_GRACE_MS,
): boolean {
  if (!quota?.fetchedAt || !Array.isArray(quota.groups)) {
    return false;
  }
  const fetchedMs = Date.parse(quota.fetchedAt);
  if (!Number.isFinite(fetchedMs)) {
    return false;
  }
  for (const group of quota.groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const bucket of group.buckets) {
      if (!bucket?.resetTime) continue;
      const resetMs = Date.parse(bucket.resetTime);
      if (!Number.isFinite(resetMs)) continue;
      if (fetchedMs < resetMs && nowMs >= resetMs + graceMs) {
        return true;
      }
    }
  }
  return false;
}

export function computeAutoFailureBackoffMs(consecutiveFailures: number): number {
  const index = Math.max(
    0,
    Math.min(consecutiveFailures - 1, AUTO_FAILURE_BACKOFF_MS.length - 1),
  );
  return AUTO_FAILURE_BACKOFF_MS[index];
}

export function decideAutoQuotaRefresh(
  input: AutoRefreshDecisionInput,
): AutoRefreshReason | null {
  if (!input.isVisible || input.isRefreshing || !input.didInitialAutoFetch) {
    return null;
  }
  if (input.nowMs < input.nextAutoAllowedMs) {
    return null;
  }

  if (
    input.quota &&
    hasCrossedResetBoundary(input.quota, input.nowMs) &&
    input.nowMs - input.lastAutoAttemptMs >= RESET_MIN_GAP_MS
  ) {
    return 'reset';
  }

  if (!input.hasPendingActivity) {
    return null;
  }

  if (input.nowMs - input.lastAutoAttemptMs < AUTO_MIN_INTERVAL_MS) {
    return null;
  }

  if (input.quota?.fetchedAt) {
    const fetchedMs = Date.parse(input.quota.fetchedAt);
    if (Number.isFinite(fetchedMs) && input.nowMs - fetchedMs < AUTO_MIN_INTERVAL_MS) {
      return null;
    }
  }

  return 'activity';
}
