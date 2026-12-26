export const UPDATE_NOTICE_STORAGE_KEY = 'at_pet_update_notice_v1';
export const GITHUB_RELEASES_API =
  'https://api.github.com/repos/Yadoon/ai-attention-filter-pet/releases/latest';
export const GITHUB_RELEASES_URL =
  'https://github.com/Yadoon/ai-attention-filter-pet/releases';
export const MANUAL_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateNoticeState {
  justUpdated?: {
    fromVersion: string;
    toVersion: string;
    updatedAt: number;
    dismissed?: boolean;
  };
  availableUpdate?: {
    latestVersion: string;
    releaseUrl: string;
    checkedAt: number;
    dismissedVersion?: string;
  };
  lastCheckAt?: number;
}

export interface ActiveUpdateBanner {
  kind: 'just_updated' | 'update_available';
  version: string;
  fromVersion?: string;
  releaseUrl: string;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '').split(/[+-]/)[0] ?? '';
}

/**
 * Compare two semver-like strings (e.g. "v0.3.4" vs "0.3.3").
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersion(b)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export function buildReleaseUrl(version: string): string {
  const clean = normalizeVersion(version);
  if (!clean) return GITHUB_RELEASES_URL;
  return `${GITHUB_RELEASES_URL}/tag/v${clean}`;
}

export function selectActiveUpdateBanner(
  state: UpdateNoticeState | null | undefined,
  currentVersion: string,
): ActiveUpdateBanner | null {
  if (!state) return null;
  const current = normalizeVersion(currentVersion);
  if (!current) return null;

  const avail = state.availableUpdate;
  if (avail && avail.latestVersion) {
    const latest = normalizeVersion(avail.latestVersion);
    if (
      latest &&
      compareSemver(latest, current) > 0 &&
      normalizeVersion(avail.dismissedVersion ?? '') !== latest
    ) {
      return {
        kind: 'update_available',
        version: latest,
        releaseUrl: avail.releaseUrl || buildReleaseUrl(latest),
      };
    }
  }

  const updated = state.justUpdated;
  if (updated && !updated.dismissed) {
    const to = normalizeVersion(updated.toVersion);
    const from = normalizeVersion(updated.fromVersion);
    if (to && to === current && from && from !== current) {
      return {
        kind: 'just_updated',
        version: to,
        fromVersion: from,
        releaseUrl: buildReleaseUrl(to),
      };
    }
  }

  return null;
}
